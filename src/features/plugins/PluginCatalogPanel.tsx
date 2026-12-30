import { useEffect, useRef, useState } from "react";
import { Button } from "@/ui";
import { __t } from "@/i18n";
import {
    getPluginError,
    getPlugins,
    initPlugins,
    installPluginFromUrl,
    subscribePlugins,
} from "./runtime";
import type { PluginRecord } from "./runtime";
import { BUILTIN_PLUGINS, builtinPluginUrl, isBuiltinPluginInstalled } from "./catalog";
import type { BuiltinPluginEntry } from "./catalog";
import "./plugins.css";

export interface PluginCatalogPanelProps {
    /** Close the window (popup or in-page fallback). */
    onClose?: () => void;
}

type Tone = "info" | "success" | "error";

interface CatalogStatus {
    tone: Tone;
    text: string;
}

function errorText(err: unknown): string {
    if (err instanceof Error && err.message) return err.message;
    if (typeof err === "string" && err.trim()) return err;
    return __t("操作失败，请重试。");
}

/**
 * Standalone "Get Add-ons…" browser window content: the Anki Web NG built-in
 * plugin catalog. Kept out of the Add-ons dialog on purpose.
 */
export function PluginCatalogPanel({ onClose }: PluginCatalogPanelProps) {
    const [, setTick] = useState(0);
    const [busy, setBusy] = useState<string | null>(null);
    const [status, setStatus] = useState<CatalogStatus | null>(null);
    const busyRef = useRef(false);

    useEffect(() => subscribePlugins(() => setTick((n) => n + 1)), []);

    useEffect(() => {
        setStatus(null);
        void initPlugins().catch((err) => {
            setStatus({ tone: "error", text: errorText(err) });
        });
    }, []);

    const plugins = getPlugins();

    const handleInstall = (entry: BuiltinPluginEntry) => {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(entry.slug);
        setStatus(null);
        void (async () => {
            try {
                const record: PluginRecord = await installPluginFromUrl(
                    builtinPluginUrl(entry, window.location.origin, import.meta.env.BASE_URL || "/"),
                );
                const error = getPluginError(record.id);
                if (error) {
                    setStatus({
                        tone: "error",
                        text: __t("插件「{name}」已安装，但加载失败：{message}", { name: record.name, message: error }),
                    });
                } else {
                    setStatus({ tone: "success", text: __t("已安装并加载插件「{name}」。", { name: record.name }) });
                }
            } catch (err) {
                setStatus({ tone: "error", text: errorText(err) });
            } finally {
                busyRef.current = false;
                setBusy(null);
            }
        })();
    };

    return (
        <div className="plugins-window" data-testid="plugin-catalog-window">
            <div className="plugins-catalog plugins-catalog--window">
                <div className="plugins-catalog__head">
                    <h2 className="plugins-catalog__title">{__t("Anki Web NG 插件")}</h2>
                    <p className="plugins-catalog__note">
                        {__t("由 Anki Web NG 项目制作的非官方插件，与 Anki 官方及原作者无关。")}
                    </p>
                </div>
                {status ? (
                    <div
                        className={`plugins-status plugins-status--${status.tone}`}
                        role={status.tone === "error" ? "alert" : "status"}
                        data-testid="plugin-catalog-status"
                    >
                        {status.text}
                    </div>
                ) : null}
                <div className="plugins-catalog__list" role="list" data-testid="plugin-catalog">
                    {BUILTIN_PLUGINS.map((entry) => {
                        const installed = isBuiltinPluginInstalled(entry, plugins);
                        return (
                            <div
                                className="plugins-catalog__item"
                                role="listitem"
                                data-testid={`plugin-catalog-item-${entry.slug}`}
                                key={entry.slug}
                            >
                                <div className="plugins-catalog__info">
                                    <div className="plugins-catalog__name">{entry.name}</div>
                                    <div className="plugins-catalog__desc">{entry.description}</div>
                                </div>
                                <Button
                                    size="sm"
                                    variant={installed ? undefined : "primary"}
                                    disabled={busy !== null || installed}
                                    onClick={() => handleInstall(entry)}
                                    data-testid={`plugin-catalog-install-${entry.slug}`}
                                >
                                    {installed
                                        ? __t("已安装")
                                        : busy === entry.slug
                                          ? __t("安装中…")
                                          : __t("安装")}
                                </Button>
                            </div>
                        );
                    })}
                </div>
                <div className="plugins-window-footer">
                    <span className="plugins-footer__count">
                        {__t("非官方 · 与 Anki 无关")}
                    </span>
                    {onClose ? (
                        <Button size="sm" onClick={onClose} data-testid="plugin-catalog-close">
                            {__t("关闭")}
                        </Button>
                    ) : null}
                </div>
            </div>
        </div>
    );
}

export default PluginCatalogPanel;
