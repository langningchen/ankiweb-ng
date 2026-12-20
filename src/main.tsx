import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/base.css";
import "./appearance/distractions.css";
import { applyDistractionPrefs, initTheme, themeDebug } from "./appearance";
import { __t, corePreferredLangs, i18nDebug, initI18n } from "./i18n";
import { installImageOcclusionRuntime } from "./runtime/imageOcclusion";
import { initPwaInstall } from "./app/pwa";

/**
 * App entry.
 *   1. initTheme(): apply the stored appearance (system / light / dark) before paint.
 *   2. initI18n(): load the dictionary for the stored language and set <html lang/dir>.
 *   3. Boot splash + install the Anki wasm core with preferredLangs = the chosen
 *      interface language (the core fixes its locale at BackendInit).
 *   4. Dynamically import App so module-level translated constants see the dictionary.
 * Add ?mock to the URL to skip the wasm core and stay on the demo backend.
 */
const skipRuntimeBootstrap = new URLSearchParams(window.location.search).has("mock");

initTheme();
applyDistractionPrefs();
initPwaInstall();

const g = globalThis as unknown as Record<string, unknown>;

interface BootError {
    code: string;
    message: string;
    profileId?: string;
    canTakeOver?: boolean;
}

interface BootstrapModule {
    install?: (options?: { preferredLangs?: string[] }) => Promise<{ ok?: boolean; error?: BootError } | void> | { ok?: boolean; error?: BootError } | void;
    takeOverLastProfile?: () => Promise<{ ok?: boolean; error?: BootError } | void> | { ok?: boolean; error?: BootError } | void;
}

async function runRuntimeBootstrap(): Promise<{ error?: BootError } | void> {
    if (skipRuntimeBootstrap) return;
    const modules = import.meta.glob("/src/core/bootstrap.{ts,tsx}");
    for (const load of Object.values(modules)) {
        try {
            const mod = (await load()) as BootstrapModule;
            const result = await mod.install?.({ preferredLangs: corePreferredLangs() });
            // setBackend() already notifies the store; this covers adapters that
            // only inject window.__ankiBackend instead of calling setBackend().
            const [{ getBackend }, { useAppStore }] = await Promise.all([import("./app/backend"), import("./app/store")]);
            const active = getBackend();
            if (active.id !== "mock" && useAppStore.getState().backend !== active) {
                useAppStore.getState().attachBackend(active);
            }
            if (result && typeof result === "object" && "ok" in result && result.ok === false) {
                console.warn("[anki] core install failed; keeping demo data", result);
                return { error: result.error };
            }
        } catch (err) {
            console.error("[anki] runtime bootstrap failed; keeping demo data", err);
        }
    }
}

/** Try to take over the locked profile from the tab that currently owns it. */
async function takeOverLockedProfile(): Promise<{ ok?: boolean; error?: BootError } | void> {
    const modules = import.meta.glob("/src/core/bootstrap.{ts,tsx}");
    for (const load of Object.values(modules)) {
        const mod = (await load()) as BootstrapModule;
        return mod.takeOverLastProfile?.();
    }
}

/**
 * The Anki core loads asynchronously (the wasm module is ~35 MB). Wait for it
 * before mounting the UI so that every screen and deep link sees the real
 * collection, and no user action can accidentally land on the demo backend.
 * If the core fails to initialise, install() keeps the mock backend so the
 * shell still renders (with an error toast).
 */
function showBootSplash(): void {
    const container = document.getElementById("root");
    if (!container) return;
    const loadingText = __t("正在加载 Anki 核心…");
    container.innerHTML =
        '<div role="status" aria-live="polite" style="height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:var(--canvas);color:var(--fg-subtle);font:13px \'Segoe UI\', \'Microsoft YaHei UI\', \'Noto Sans CJK SC\', sans-serif">' +
        '<img src="/anki-logo-thin.png" alt="" width="160" height="48" style="opacity:.85" />' +
        "<div></div>" +
        "</div>";
    const label = container.querySelector("div > div");
    if (label) label.textContent = loadingText;
}

async function start(): Promise<void> {
    installImageOcclusionRuntime();
    const container = document.getElementById("root");
    if (!container) throw new Error("Root element #root not found");
    await initI18n();
    g.__ankiI18n = i18nDebug;
    g.__ankiTheme = themeDebug;
    let boot: { error?: BootError } | void = undefined;
    if (!skipRuntimeBootstrap) {
        showBootSplash();
        boot = await runRuntimeBootstrap();
        container.innerHTML = "";
    }
    const bootError = boot && "error" in boot ? boot.error : undefined;
    if (bootError && bootError.code === "locked" && bootError.canTakeOver !== false) {
        showProfileLockScreen(container, bootError);
        return;
    }
    await renderApp(container);
}

async function renderApp(container: HTMLElement): Promise<void> {
    container.innerHTML = "";
    // Imported after initI18n() so module-level translated constants use the active dictionary.
    const { App } = await import("./app/App");
    createRoot(container).render(
        <StrictMode>
            <App />
        </StrictMode>,
    );
}

/**
 * Shown when the selected profile is already open in another browser tab.
 * The user can take over here (the other tab saves and closes) or continue
 * with the demo data.
 */
function showProfileLockScreen(container: HTMLElement, error: BootError): void {
    container.innerHTML = "";
    const wrap = document.createElement("div");
    wrap.dataset.testid = "profile-lock-screen";
    wrap.setAttribute("role", "alertdialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.style.cssText =
        "height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;background:var(--canvas);color:var(--fg);font:13px 'Segoe UI','Microsoft YaHei UI','Noto Sans CJK SC',sans-serif";
    const logo = document.createElement("img");
    logo.src = "/anki-logo-thin.png";
    logo.alt = "";
    logo.width = 160;
    logo.height = 48;
    logo.style.opacity = "0.85";
    const title = document.createElement("div");
    title.style.cssText = "font-size:16px;font-weight:600";
    title.textContent = __t("该账户已在其他标签页打开");
    const detail = document.createElement("div");
    detail.style.cssText = "max-width:440px;color:var(--fg-subtle);line-height:1.6";
    detail.textContent = __t("此账户已在其他标签页中打开。") + " " + __t("接管后，另一个标签页会自动保存并关闭。");
    const status = document.createElement("div");
    status.dataset.testid = "profile-lock-status";
    status.style.cssText = "min-height:20px;color:var(--fg-subtle)";
    status.setAttribute("role", "status");
    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:10px;flex-wrap:wrap;justify-content:center";
    const takeOver = document.createElement("button");
    takeOver.type = "button";
    takeOver.dataset.testid = "profile-lock-takeover";
    takeOver.textContent = __t("在此标签页接管");
    takeOver.style.cssText =
        "appearance:none;border:1px solid var(--accent);border-radius:4px;background:var(--accent);color:#fff;padding:6px 14px;font:inherit;cursor:pointer";
    const demo = document.createElement("button");
    demo.type = "button";
    demo.dataset.testid = "profile-lock-demo";
    demo.textContent = __t("仍使用演示数据");
    demo.style.cssText =
        "appearance:none;border:1px solid var(--border);border-radius:4px;background:var(--canvas-elevated);color:var(--fg);padding:6px 14px;font:inherit;cursor:pointer";
    takeOver.addEventListener("click", () => {
        takeOver.disabled = true;
        demo.disabled = true;
        status.textContent = __t("正在接管账户…");
        void takeOverLockedProfile()
            .then(async (result) => {
                if (result && result.ok === false) {
                    status.textContent = __t("接管失败，请重试。") + (result.error?.message ? ": " + result.error.message : "");
                    takeOver.disabled = false;
                    demo.disabled = false;
                    return;
                }
                await renderApp(container);
            })
            .catch((err) => {
                status.textContent = __t("接管失败，请重试。") + ": " + (err instanceof Error ? err.message : String(err));
                takeOver.disabled = false;
                demo.disabled = false;
            });
    });
    demo.addEventListener("click", () => {
        void renderApp(container);
    });
    actions.append(takeOver, demo);
    wrap.append(logo, title, detail, status, actions);
    container.append(wrap);
    takeOver.focus();
}

void start();
