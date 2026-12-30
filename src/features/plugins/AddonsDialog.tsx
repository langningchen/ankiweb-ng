import { useEffect, useRef, useState } from "react";
import { Button, Dialog, Input, cn } from "@/ui";
import { __t } from "@/i18n";
import {
    checkForPluginUpdates,
    deletePlugin,
    getPluginError,
    getPlugins,
    hasPluginSettings,
    initPlugins,
    installPluginFromFile,
    installPluginFromUrl,
    reloadPlugin,
    setPluginEnabled,
    subscribePlugins,
} from "./runtime";
import type { PluginRecord } from "./runtime";
import { useAppStore } from "@/app/store";
import "./plugins.css";

export interface AddonsDialogProps {
    /** Whether the dialog is open. */
    open: boolean;
    /** Close the dialog (wired by the App DialogLayer). */
    onClose: () => void;
}

type Tone = "info" | "success" | "error";

interface DialogStatus {
    tone: Tone;
    text: string;
}

function errorText(err: unknown): string {
    if (err instanceof Error && err.message) return err.message;
    if (typeof err === "string" && err.trim()) return err;
    return __t("操作失败，请重试。");
}

function loadFailureText(plugin: PluginRecord, error: string): string {
    return __t("插件「{name}」已安装，但加载失败：{message}", { name: plugin.name, message: error });
}

/**
 * Tools → Plugins dialog, laid out like the original Anki Add-ons window:
 * installed plugins on the left, action buttons in a column on the right.
 * The built-in unofficial plugin catalog opens in a separate dialog via
 * "Get Add-ons…" (see PluginCatalogDialog.tsx).
 */
export function AddonsDialog({ open, onClose }: AddonsDialogProps) {
    const [, setTick] = useState(0);
    const [busy, setBusy] = useState<string | null>(null);
    const [status, setStatus] = useState<DialogStatus | null>(null);
    const openWindow = useAppStore((s) => s.openWindow);
    const openDialog = useAppStore((s) => s.openDialog);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [urlOpen, setUrlOpen] = useState(false);
    const [url, setUrl] = useState("");
    const [urlError, setUrlError] = useState<string | null>(null);
    const [urlBusy, setUrlBusy] = useState(false);
    const busyRef = useRef(false);

    useEffect(() => subscribePlugins(() => setTick((n) => n + 1)), []);

    useEffect(() => {
        if (!open) {
            setUrlOpen(false);
            return;
        }
        setStatus(null);
        void initPlugins().catch((err) => {
            setStatus({ tone: "error", text: errorText(err) });
        });
    }, [open]);

    const plugins = getPlugins();
    // Original Add-ons dialog order: enabled add-ons first, then case-insensitive name.
    const sortedPlugins = [...plugins].sort(
        (a, b) => Number(!a.enabled) - Number(!b.enabled) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
    );
    const selected = selectedId ? plugins.find((plugin) => plugin.id === selectedId) ?? null : null;

    useEffect(() => {
        if (selectedId && !plugins.some((plugin) => plugin.id === selectedId)) {
            setSelectedId(null);
        }
    }, [plugins, selectedId]);

    const run = async (key: string, action: () => Promise<void>) => {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(key);
        setStatus(null);
        try {
            await action();
        } catch (err) {
            setStatus({ tone: "error", text: errorText(err) });
        } finally {
            busyRef.current = false;
            setBusy(null);
        }
    };

    const reportInstalled = (record: PluginRecord) => {
        setSelectedId(record.id);
        const error = getPluginError(record.id);
        if (error) setStatus({ tone: "error", text: loadFailureText(record, error) });
        else setStatus({ tone: "success", text: __t("已安装并加载插件「{name}」。", { name: record.name }) });
    };

    const handleFile = (file: File) =>
        run("install-file", async () => {
            const record = await installPluginFromFile(file);
            reportInstalled(record);
        });

    const openUrlDialog = () => {
        setUrlError(null);
        setUrlOpen(true);
    };

    const submitUrl = async () => {
        if (urlBusy) return;
        setUrlBusy(true);
        setUrlError(null);
        try {
            const record = await installPluginFromUrl(url);
            setUrlOpen(false);
            setUrl("");
            reportInstalled(record);
        } catch (err) {
            setUrlError(errorText(err));
        } finally {
            setUrlBusy(false);
        }
    };

    const handleToggle = (plugin: PluginRecord) =>
        run(`toggle-${plugin.id}`, async () => {
            const next = await setPluginEnabled(plugin.id, !plugin.enabled);
            if (!plugin.enabled) {
                const error = getPluginError(plugin.id);
                if (error) {
                    setStatus({
                        tone: "error",
                        text: __t("启用插件「{name}」失败：{message}", { name: next.name, message: error }),
                    });
                    return;
                }
                setStatus({ tone: "success", text: __t("已启用插件「{name}」。", { name: next.name }) });
            } else {
                setStatus({ tone: "info", text: __t("已禁用插件「{name}」。", { name: next.name }) });
            }
        });

    const handleDelete = (plugin: PluginRecord) =>
        run(`delete-${plugin.id}`, async () => {
            await deletePlugin(plugin.id);
            if (selectedId === plugin.id) setSelectedId(null);
            setStatus({ tone: "info", text: __t("已删除插件「{name}」。", { name: plugin.name }) });
        });

    const handleReload = (plugin: PluginRecord) =>
        run(`reload-${plugin.id}`, async () => {
            const next = await reloadPlugin(plugin.id);
            const error = getPluginError(plugin.id);
            if (error) {
                setStatus({
                    tone: "error",
                    text: __t("重新加载插件「{name}」失败：{message}", { name: next.name, message: error }),
                });
                return;
            }
            setStatus({ tone: "success", text: __t("已重新加载插件「{name}」。", { name: next.name }) });
        });

    const handleCheckUpdates = () =>
        run("check-updates", async () => {
            const result = await checkForPluginUpdates();
            if (result.failed > 0) {
                setStatus({
                    tone: "error",
                    text: __t("检查更新失败：{count} 个插件无法更新。", { count: result.failed }),
                });
                return;
            }
            if (result.updated > 0) {
                setStatus({ tone: "success", text: __t("已更新 {count} 个插件。", { count: result.updated }) });
                return;
            }
            setStatus({ tone: "info", text: __t("没有可用更新。") });
        });

    const handleOpenSettings = () => {
        if (!selected || busyRef.current) return;
        if (!hasPluginSettings(selected.id)) {
            setStatus({ tone: "info", text: __t("该插件没有可用的设置界面。") });
            return;
        }
        // Unified host settings window; the plugin only renders the inner content.
        openDialog("pluginSettings", { pluginId: selected.id });
    };

    const disabled = busy !== null;
    const canUseSelected = !!selected && !disabled;
    const canOpenSettings = canUseSelected && hasPluginSettings(selected?.id ?? "");

    const footer = (
        <div className="plugins-footer">
            <span className="plugins-footer__count">{__t("已安装 {count} 个插件", { count: plugins.length })}</span>
            <Button size="sm" onClick={onClose} data-testid="plugin-close">
                {__t("关闭")}
            </Button>
        </div>
    );

    return (
        <>
            <Dialog
                open={open}
                title={__t("插件")}
                onClose={onClose}
                width={800}
                height={560}
                className="plugins-dialog"
                bodyClassName="plugins-dialog__body"
                footer={footer}
                testId="dialog-addons"
            >
                <div className="plugins">
                    <div className="plugins-head">
                        <h2 className="plugins-head__title">{__t("插件")}</h2>
                    </div>
                    <div className="plugins-body">
                        <div className="plugins-main">
                            <p className="plugins-hint">{__t("更改将立即生效。")}</p>
                            <div className="plugins-list" role="listbox" aria-label={__t("已安装插件")} data-testid="plugin-list">
                                {plugins.length === 0 ? (
                                    <div className="plugins-empty" data-testid="plugin-empty">
                                        {__t("尚未安装任何插件")}
                                    </div>
                                ) : (
                                    sortedPlugins.map((plugin) => {
                                        const error = getPluginError(plugin.id);
                                        const isSelected = selectedId === plugin.id;
                                        return (
                                            <button
                                                type="button"
                                                role="option"
                                                aria-selected={isSelected}
                                                key={plugin.id}
                                                data-testid={`plugin-item-${plugin.id}`}
                                                className={cn(
                                                    "plugins-item",
                                                    isSelected && "is-selected",
                                                    !plugin.enabled && "is-disabled",
                                                )}
                                                title={plugin.description || plugin.name}
                                                onClick={() => setSelectedId(plugin.id)}
                                            >
                                                <span className="plugins-item__name">
                                                    {plugin.name}
                                                    {!plugin.enabled ? ` ${__t("（已禁用）")}` : ""}
                                                </span>
                                                {error ? (
                                                    <span className="plugins-item__error" data-testid={`plugin-error-${plugin.id}`}>
                                                        {__t("加载失败：{message}", { message: error })}
                                                    </span>
                                                ) : null}
                                            </button>
                                        );
                                    })
                                )}
                            </div>
                            {status ? (
                                <div
                                    className={`plugins-status plugins-status--${status.tone}`}
                                    role={status.tone === "error" ? "alert" : "status"}
                                    data-testid="plugin-status"
                                >
                                    {status.text}
                                </div>
                            ) : null}
                            <div className="plugins-notice" data-testid="plugin-desktop-notice">
                                <span className="plugins-notice__text">
                                    {__t("仅支持浏览器 JS 插件；桌面插件（Python/Qt）无法运行。")}{" "}
                                </span>
                                <a
                                    className="plugins-notice__link"
                                    href={`${import.meta.env.BASE_URL || "/"}docs/PLUGINS.md`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    data-testid="plugin-docs-link"
                                >
                                    {__t("查看插件说明（docs/PLUGINS.md）")}
                                </a>
                            </div>
                        </div>
                        <div className="plugins-side">
                            <Button
                                fullWidth
                                onClick={() => openWindow("pluginCatalog")}
                                disabled={disabled}
                                data-testid="plugin-get-addons"
                            >
                                {__t("获取插件…")}
                            </Button>
                            <label
                                className={cn("ui-btn", "ui-btn--full", "plugins-file-btn", disabled && "is-disabled")}
                                aria-disabled={disabled}
                            >
                                <span className="ui-btn__label">{__t("本地安装…")}</span>
                                <input
                                    type="file"
                                    className="plugins-file__input"
                                    data-testid="plugin-install-file"
                                    accept=".js,.mjs,text/javascript,application/javascript"
                                    disabled={disabled}
                                    aria-label={__t("选择本地插件文件")}
                                    onChange={(e) => {
                                        const file = e.target.files?.[0];
                                        e.target.value = "";
                                        if (file) void handleFile(file);
                                    }}
                                />
                            </label>
                            <Button
                                fullWidth
                                onClick={() => void handleCheckUpdates()}
                                disabled={disabled}
                                data-testid="plugin-check-updates"
                            >
                                {__t("检查更新")}
                            </Button>
                            <Button
                                fullWidth
                                onClick={openUrlDialog}
                                disabled={disabled}
                                data-testid="plugin-url-open"
                            >
                                {__t("从 URL 安装…")}
                            </Button>
                            <div className="plugins-side__spacer" />
                            <Button
                                fullWidth
                                onClick={handleOpenSettings}
                                disabled={!canOpenSettings}
                                data-testid="plugin-settings"
                            >
                                {__t("插件设置")}
                            </Button>
                            <Button
                                fullWidth
                                onClick={() => selected && void handleReload(selected)}
                                disabled={!canUseSelected}
                                data-testid="plugin-reload"
                            >
                                {__t("重新加载")}
                            </Button>
                            <Button
                                fullWidth
                                onClick={() => selected && void handleToggle(selected)}
                                disabled={!canUseSelected}
                                data-testid="plugin-toggle"
                            >
                                {__t("启用/禁用")}
                            </Button>
                            <Button
                                fullWidth
                                variant="danger"
                                onClick={() => selected && void handleDelete(selected)}
                                disabled={!canUseSelected}
                                data-testid="plugin-delete"
                            >
                                {__t("删除")}
                            </Button>
                        </div>
                    </div>
                </div>
            </Dialog>

            {urlOpen ? (
                <Dialog
                    open
                    title={__t("从 URL 安装插件")}
                    onClose={() => {
                        if (!urlBusy) setUrlOpen(false);
                    }}
                    width={480}
                    className="dialog-compact plugins-url-dialog"
                    testId="dialog-plugin-url"
                    footer={
                        <>
                            <Button
                                onClick={() => setUrlOpen(false)}
                                disabled={urlBusy}
                                data-testid="plugin-url-cancel"
                            >
                                {__t("取消")}
                            </Button>
                            <Button
                                variant="primary"
                                onClick={() => void submitUrl()}
                                disabled={urlBusy || url.trim() === ""}
                                data-testid="plugin-install-url"
                            >
                                {urlBusy ? __t("安装中…") : __t("安装")}
                            </Button>
                        </>
                    }
                >
                    <form
                        className="dialog-form"
                        onSubmit={(e) => {
                            e.preventDefault();
                            void submitUrl();
                        }}
                    >
                        <label className="dialog-label" htmlFor="plugin-url-input">
                            {__t("插件脚本 URL")}
                        </label>
                        <Input
                            id="plugin-url-input"
                            data-testid="plugin-url-input"
                            type="url"
                            autoFocus
                            value={url}
                            invalid={!!urlError}
                            placeholder={__t("插件脚本 URL，例如 https://example.com/plugin.js")}
                            onChange={(e) => {
                                setUrl(e.target.value);
                                setUrlError(null);
                            }}
                        />
                        <div className="plugins-url-dialog__hint">
                            {__t("支持 .js / .mjs 单文件；.ankiaddon / .zip / .py 会被拒绝。")}
                        </div>
                        {urlError ? (
                            <div className="dialog-error" role="alert" data-testid="plugin-url-error">
                                {urlError}
                            </div>
                        ) : null}
                    </form>
                </Dialog>
            ) : null}

        </>
    );
}

export default AddonsDialog;
