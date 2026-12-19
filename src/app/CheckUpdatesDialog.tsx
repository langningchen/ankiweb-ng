/**
 * 检查更新 — queries the latest official Anki release on GitHub and compares it
 * with the interface version mirrored by Anki Web NG (26.11). Network / rate
 * limit failures show an explicit error instead of pretending to be up to date.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Dialog } from "@/ui";
import { __t, getLanguage } from "@/i18n";
import { getCheckUpdatesPref } from "@/features/options";
import { useAppStore } from "./store";

/** Anki interface version this web shell mirrors. */
export const APP_VERSION = "26.11";

const RELEASES_API = "https://api.github.com/repos/ankitects/anki/releases/latest";
const RELEASES_PAGE = "https://github.com/ankitects/anki/releases";
const REQUEST_TIMEOUT_MS = 10_000;

interface ReleaseInfo {
    version: string;
    name: string;
    publishedAt: string | null;
    htmlUrl: string;
}

type UpdateState =
    | { status: "loading" }
    | { status: "success"; release: ReleaseInfo; upToDate: boolean }
    | { status: "error"; message: string; detail?: string };

interface GitHubRelease {
    tag_name?: unknown;
    name?: unknown;
    html_url?: unknown;
    published_at?: unknown;
}

/** Numeric version comparison: "26.12" > "26.11", "26.11.1" > "26.11". */
export function compareVersions(a: string, b: string): number {
    const parse = (v: string) =>
        String(v)
            .trim()
            .replace(/^v/i, "")
            .split(/[^0-9]+/)
            .filter((p) => p !== "")
            .map((p) => Number(p));
    const pa = parse(a);
    const pb = parse(b);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
        const x = pa[i] ?? 0;
        const y = pb[i] ?? 0;
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
}

function formatDate(iso: string | null | undefined): string {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    try {
        return new Intl.DateTimeFormat(getLanguage(), { year: "numeric", month: "short", day: "numeric" }).format(date);
    } catch {
        return date.toISOString().slice(0, 10);
    }
}

class UpdateRequestError extends Error {
    detail?: string;
    constructor(message: string, detail?: string) {
        super(message);
        this.name = "UpdateRequestError";
        this.detail = detail;
    }
}

/** Fetches the latest official Anki release (shared by the dialog and the startup auto-check). */
async function requestLatestRelease(signal?: AbortSignal): Promise<ReleaseInfo> {
    let res: Response;
    try {
        res = await fetch(RELEASES_API, {
            signal,
            cache: "no-store",
            headers: { Accept: "application/vnd.github+json" },
        });
    } catch (err) {
        throw new UpdateRequestError(
            "无法连接 GitHub 发布接口，请检查网络连接后重试。",
            err instanceof Error && err.message ? err.message : undefined,
        );
    }
    if (!res.ok) {
        if ((res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0") {
            const reset = res.headers.get("x-ratelimit-reset");
            const at = formatDate(reset ? new Date(Number(reset) * 1000).toISOString() : null);
            throw new UpdateRequestError(
                "GitHub API 请求过于频繁（限流），请稍后重试。",
                at ? `限流重置时间：${at}` : undefined,
            );
        }
        throw new UpdateRequestError(`检查更新失败（HTTP ${res.status}）。`);
    }
    const data = (await res.json()) as GitHubRelease;
    const tag = typeof data.tag_name === "string" ? data.tag_name.trim() : "";
    if (!tag) throw new UpdateRequestError("检查更新失败：GitHub 返回了无法识别的响应。");
    const version = tag.replace(/^v/i, "");
    return {
        version,
        name: typeof data.name === "string" && data.name.trim() ? data.name.trim() : version,
        publishedAt: typeof data.published_at === "string" ? data.published_at : null,
        htmlUrl: typeof data.html_url === "string" && data.html_url.trim() ? data.html_url.trim() : RELEASES_PAGE,
    };
}

/* --------------------------------------------------------------------------
 * Startup auto update check (首选项 → 检查程序更新, default on).
 * Throttled to once per 24h; silently ignores failures; skipped in popup
 * windows, offline, and under automation (navigator.webdriver) so e2e runs do
 * not hit GitHub / log network errors. The manual 帮助 → 检查更新 dialog stays
 * unconditional.
 * -------------------------------------------------------------------------- */
const AUTO_CHECK_LAST_KEY = "ankiweb-ng.checkUpdates.last";
const AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export type AutoUpdateResult =
    | { status: "update"; version: string; url: string }
    | { status: "latest"; version: string }
    | { status: "error" }
    | { status: "skipped" };

export async function runAutoUpdateCheck(): Promise<AutoUpdateResult> {
    try {
        if (typeof window === "undefined") return { status: "skipped" };
        if ((navigator as Navigator & { webdriver?: boolean }).webdriver) return { status: "skipped" };
        try {
            if (new URLSearchParams(window.location.search).get("popup") === "1") return { status: "skipped" };
        } catch {
            /* ignore */
        }
        if (typeof getCheckUpdatesPref === "function" && !getCheckUpdatesPref()) return { status: "skipped" };
        if (navigator.onLine === false) return { status: "skipped" };
        const now = Date.now();
        let last = 0;
        try {
            last = Number(window.localStorage.getItem(AUTO_CHECK_LAST_KEY) ?? "0");
        } catch {
            /* storage unavailable: still check */
        }
        if (Number.isFinite(last) && last > 0 && now - last < AUTO_CHECK_INTERVAL_MS) return { status: "skipped" };
        try {
            window.localStorage.setItem(AUTO_CHECK_LAST_KEY, String(now));
        } catch {
            /* ignore */
        }
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        try {
            const release = await requestLatestRelease(controller.signal);
            if (compareVersions(release.version, APP_VERSION) > 0) {
                useAppStore.getState().notify(__t("发现新版本 Anki {version}。", { version: release.version }), "info");
                return { status: "update", version: release.version, url: release.htmlUrl };
            }
            return { status: "latest", version: release.version };
        } finally {
            window.clearTimeout(timer);
        }
    } catch {
        // Auto-check failures are silent (manual dialog reports errors explicitly).
        return { status: "error" };
    }
}

export interface CheckUpdatesDialogProps {
    open: boolean;
    onClose: () => void;
}

export function CheckUpdatesDialog({ open, onClose }: CheckUpdatesDialogProps) {
    const [state, setState] = useState<UpdateState>({ status: "loading" });
    const abortRef = useRef<AbortController | null>(null);
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            abortRef.current?.abort();
        };
    }, []);

    const check = useCallback(async () => {
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        let timedOut = false;
        const timer = window.setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, REQUEST_TIMEOUT_MS);
        setState({ status: "loading" });
        try {
            const release = await requestLatestRelease(controller.signal);
            if (!mountedRef.current || abortRef.current !== controller) return;
            setState({ status: "success", release, upToDate: compareVersions(release.version, APP_VERSION) <= 0 });
        } catch (err) {
            if (!mountedRef.current || abortRef.current !== controller) return;
            if (timedOut) {
                setState({ status: "error", message: "请求超时。", detail: "无法连接 GitHub 发布接口，请检查网络连接后重试。" });
                return;
            }
            if (err instanceof UpdateRequestError) {
                setState({ status: "error", message: err.message, detail: err.detail });
            } else {
                setState({
                    status: "error",
                    message: "无法连接 GitHub 发布接口，请检查网络连接后重试。",
                    detail: err instanceof Error && err.message ? err.message : undefined,
                });
            }
        } finally {
            window.clearTimeout(timer);
        }
    }, []);

    useEffect(() => {
        if (open) void check();
        else abortRef.current?.abort();
    }, [open, check]);

    const openReleasePage = () => {
        if (state.status !== "success") return;
        window.open(state.release.htmlUrl, "_blank", "noopener,noreferrer");
    };

    return (
        <Dialog
            open={open}
            title="检查更新"
            onClose={onClose}
            width={470}
            testId="dialog-check-updates"
            footer={
                <>
                    {state.status === "success" ? (
                        <Button data-testid="check-updates-open" onClick={openReleasePage}>
                            打开发布页面
                        </Button>
                    ) : null}
                    {state.status === "error" ? (
                        <Button data-testid="check-updates-retry" onClick={() => void check()}>
                            重试
                        </Button>
                    ) : null}
                    <Button className="is-default" data-autofocus data-testid="check-updates-close" onClick={onClose}>
                        确定
                    </Button>
                </>
            }
        >
            {state.status === "loading" ? (
                <div className="dialog-message" data-testid="check-updates-loading">
                    <div className="dialog-message__main" role="status">
                        正在检查更新…
                    </div>
                    <div className="dialog-message__note">正在连接 GitHub 获取最新 Anki 版本…</div>
                </div>
            ) : null}

            {state.status === "success" ? (
                <div className="dialog-message" data-testid="check-updates-result" data-state={state.upToDate ? "latest" : "available"} data-version={state.release.version}>
                    <div className="dialog-message__main" data-testid="check-updates-headline">
                        {state.upToDate ? "当前已是最新版本。" : `发现新版本：Anki ${state.release.version}`}
                    </div>
                    <dl className="check-updates__meta">
                        <dt>当前界面版本</dt>
                        <dd data-testid="check-updates-current">{APP_VERSION}</dd>
                        <dt>最新 Anki 版本</dt>
                        <dd data-testid="check-updates-latest">{state.release.version}</dd>
                        <dt>发布时间</dt>
                        <dd data-testid="check-updates-published">{formatDate(state.release.publishedAt) || "—"}</dd>
                    </dl>
                    <div className="dialog-message__note check-updates__url" data-testid="check-updates-url">
                        {state.release.htmlUrl}
                    </div>
                    <div className="dialog-message__note">Anki Web NG · 对应 Anki 26.11 界面。</div>
                </div>
            ) : null}

            {state.status === "error" ? (
                <div className="dialog-message" data-testid="check-updates-error" role="alert">
                    <div className="dialog-message__main">{state.message}</div>
                    {state.detail ? <div className="dialog-message__note">{state.detail}</div> : null}
                </div>
            ) : null}
        </Dialog>
    );
}
