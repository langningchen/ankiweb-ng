import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import * as pluginRuntime from "./index";
import { AddonsDialog, getPlugins, initPlugins } from "./index";

/**
 * Standalone harness for the plugins dialog + runtime (mock mode, no wasm
 * core, no App shell). Open /src/features/plugins/__harness.html with Vite dev
 * to exercise the dialog, plugin install/load and the host API hooks.
 *
 *   window.__harnessLog      array of recorded host calls / events
 *   window.__harnessEmit     emit an event through window.ankiWebPlugins
 *   window.__harnessCore     attach/detach a fake window.__anki for rpc tests
 */
const log: string[] = [];

function push(entry: string): void {
    log.push(entry);
    (window as unknown as { __harnessLog?: string[] }).__harnessLog = log;
    window.dispatchEvent(new CustomEvent("harness-log"));
}

interface FakeCore {
    rpc(service: string, method: string, request?: unknown): Promise<unknown>;
    getState(): { profileId: string };
}

function attachCore(core: FakeCore | null): void {
    const g = window as unknown as { __anki?: unknown; __harnessCore?: FakeCore | null };
    if (core) g.__anki = core;
    else delete g.__anki;
    g.__harnessCore = core;
    push("core:" + (core ? "attached" : "detached"));
}

function Harness() {
    const [open, setOpen] = useState(true);
    const [lines, setLines] = useState<string[]>([]);

    useEffect(() => {
        const onLog = () => setLines([...log]);
        window.addEventListener("harness-log", onLog);
        const g = window as unknown as {
            __ankiUi?: Record<string, unknown>;
            __harnessEmit?: (name: string, payload?: unknown) => void;
            __harnessCore?: FakeCore | null;
        };
        g.__ankiUi = {
            navigate: (kind: string, params?: unknown) => push(`navigate:${kind}:${JSON.stringify(params ?? {})}`),
            openDialog: (kind: string, params?: unknown) => push(`openDialog:${kind}:${JSON.stringify(params ?? {})}`),
            openWindow: (kind: string, params?: unknown) => push(`openWindow:${kind}:${JSON.stringify(params ?? {})}`),
            refresh: () => push("refresh"),
            notify: (text: string, tone?: string) => push(`notify:${tone ?? "info"}:${text}`),
        };
        g.__harnessEmit = (name: string, payload?: unknown) => {
            (window as unknown as { ankiWebPlugins?: { emit?: (n: string, p?: unknown) => void } }).ankiWebPlugins?.emit?.(name, payload);
        };
        attachCore(null);
        void initPlugins().then(() => {
            push("initialized:" + getPlugins().length);
            (window as unknown as { ankiWebPlugins?: { on?: (n: string, h: (p: unknown) => void) => void } }).ankiWebPlugins?.on?.(
                "main:ready",
                (payload) => push("event:main:ready:" + JSON.stringify(payload ?? null)),
            );
        });
        return () => {
            window.removeEventListener("harness-log", onLog);
            delete g.__ankiUi;
            delete g.__harnessEmit;
        };
    }, []);

    return (
        <div style={{ padding: 12 }}>
            <button type="button" data-testid="harness-open-dialog" onClick={() => setOpen(true)}>
                open dialog
            </button>
            <button
                type="button"
                data-testid="harness-attach-core"
                onClick={() =>
                    attachCore({
                        rpc: async (service, method, request) => {
                            push(`core-rpc:${service}:${method}:${JSON.stringify(request ?? null)}`);
                            return { ok: true, service, method };
                        },
                        getState: () => ({ profileId: "harness-profile" }),
                    })
                }
            >
                attach fake core
            </button>
            <AddonsDialog
                open={open}
                onClose={() => {
                    push("dialog:closed");
                    setOpen(false);
                }}
            />
            <pre
                data-testid="harness-log"
                style={{ position: "fixed", left: 8, bottom: 8, zIndex: 5000, maxWidth: "46vw", margin: 0, padding: "6px 8px", background: "rgba(0,0,0,.75)", color: "#fff", fontSize: 10, maxHeight: 160, overflow: "auto", whiteSpace: "pre-wrap" }}
            >
                {lines.join("\n")}
            </pre>
        </div>
    );
}

// Expose the runtime for browser assertions (card CSS registry, errors, ...).
(window as unknown as { __pluginsRuntime?: typeof pluginRuntime }).__pluginsRuntime = pluginRuntime;

createRoot(document.getElementById("root") as HTMLElement).render(<Harness />);
