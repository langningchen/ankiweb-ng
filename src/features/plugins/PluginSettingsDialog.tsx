import { useEffect, useRef, useState } from "react";
import { Button, Dialog } from "@/ui";
import { __t } from "@/i18n";
import { getPlugins, mountPluginSettings } from "./runtime";
import "./plugins.css";

export interface PluginSettingsDialogProps {
    pluginId: string;
    onClose: () => void;
}

/**
 * Unified host settings window for plugins. The host owns the frame (title,
 * close button, footer, Escape handling); the plugin only renders into the
 * inner content container via api.registerSettingsPanel(renderer).
 */
export function PluginSettingsDialog({ pluginId, onClose }: PluginSettingsDialogProps) {
    const plugin = getPlugins().find((item) => item.id === pluginId) ?? null;
    const [error, setError] = useState<string | null>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const closeRef = useRef(onClose);
    closeRef.current = onClose;

    useEffect(() => {
        const container = contentRef.current;
        if (!container) return;
        let cancelled = false;
        let cleanup: (() => void) | null = null;
        container.innerHTML = "";
        setError(null);
        void (async () => {
            if (!plugin) {
                setError(__t("插件不存在或已被删除。"));
                return;
            }
            try {
                const result = await mountPluginSettings(pluginId, container, {
                    pluginId,
                    manifest: {
                        name: plugin.name,
                        version: plugin.version,
                        author: plugin.author,
                        description: plugin.description,
                    },
                    close: () => closeRef.current(),
                });
                if (cancelled) {
                    if (typeof result === "function") result();
                    return;
                }
                cleanup = result;
            } catch (err) {
                if (!cancelled) {
                    setError(err instanceof Error && err.message ? err.message : __t("操作失败，请重试。"));
                }
            }
        })();
        return () => {
            cancelled = true;
            if (cleanup) {
                try {
                    cleanup();
                } catch {
                    /* ignore cleanup failures */
                }
            }
            container.innerHTML = "";
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pluginId]);

    return (
        <Dialog
            open
            title={plugin ? plugin.name : __t("插件设置")}
            onClose={onClose}
            width={640}
            height={560}
            className="plugin-settings-dialog"
            bodyClassName="plugin-settings-dialog__body"
            footer={
                <div className="plugins-footer">
                    <span className="plugins-footer__count">{__t("非官方 · 与 Anki 无关")}</span>
                    <Button size="sm" onClick={onClose} data-testid="plugin-settings-close">
                        {__t("关闭")}
                    </Button>
                </div>
            }
            testId="dialog-plugin-settings"
        >
            <div className="plugin-settings-dialog__header">
                <h2 className="plugin-settings-dialog__title">{plugin ? plugin.name : __t("插件设置")}</h2>
            </div>
            {error ? (
                <div className="dialog-error" role="alert" data-testid="plugin-settings-error">
                    {error}
                </div>
            ) : null}
            <div className="plugin-settings-dialog__content" data-testid="plugin-settings-content" ref={contentRef} />
        </Dialog>
    );
}

export default PluginSettingsDialog;
