import { useEffect, useRef, useState } from "react";
import { Button, Dialog, Input, cn } from "@/ui";
import { __t } from "@/i18n";
import {
    deletePlugin,
    getPluginError,
    getPlugins,
    initPlugins,
    installPluginFromFile,
    installPluginFromUrl,
    reloadPlugin,
    setPluginEnabled,
    subscribePlugins,
} from "./runtime";
import type { PluginRecord } from "./runtime";
import { BUILTIN_PLUGINS, builtinPluginUrl, isBuiltinPluginInstalled } from "./catalog";
import type { BuiltinPluginEntry } from "./catalog";
import "./plugins.css";

export interface AddonsDialogProps {
    /** Whether the dialog is open. */
    open: boolean;
    /** Close the dialog (wired by the App DialogLayer). */
    onClose: () => void;
}

interface DialogStatus {
    tone: "info" | "success" | "error";
    text: string;
}

function errorText(err: unknown): string {
    if (err instanceof Error && err.message) return err.message;
    if (typeof err === "string") return err;
    if (err && typeof err === "object" && "message" in err) {
        const value = (err as { message?: unknown }).message;
        if (typeof value === "string" && value) return value;
    }
    return String(err);
}

function loadFailureText(plugin: PluginRecord, error: string): string {
    return __t("插件「{name}」已安装，但加载失败：{message}", { name: plugin.name, message: error });
}

/**
 * Tools → Plugins dialog. Browser JS plugins only: desktop Anki add-ons
 * (Python + PyQt/QtWebEngine, packaged as .ankiaddon) cannot run in a browser;
 * the dialog explains this and links to docs/PLUGINS.md.
 */
export function AddonsDialog({ open, onClose }: AddonsDialogProps) {
    const [, setTick] = useState(0);
    const [busy, setBusy] = useState<string | null>(null);
    const [status, setStatus] = useState<DialogStatus | null>(null);
    const [url, setUrl] = useState("");
    const busyRef = useRef(false);

    useEffect(() => subscribePlugins(() => setTick((n) => n + 1)), []);

    useEffect(() => {
        if (!open) return;
        setStatus(null);
        void initPlugins().catch((err) => {
            setStatus({ tone: "error", text: errorText(err) });
        });
    }, [open]);

    const plugins = getPlugins();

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
        const error = getPluginError(record.id);
        if (error) setStatus({ tone: "error", text: loadFailureText(record, error) });
        else setStatus({ tone: "success", text: __t("已安装并加载插件「{name}」。", { name: record.name }) });
    };

    const handleFile = (file: File) =>
        run("install-file", async () => {
            const record = await installPluginFromFile(file);
            reportInstalled(record);
        });

    const handleUrl = () =>
        run("install-url", async () => {
            const record = await installPluginFromUrl(url);
            setUrl("");
            reportInstalled(record);
        });

    const handleBuiltin = (entry: BuiltinPluginEntry) =>
        run(`builtin-${entry.slug}`, async () => {
            const record = await installPluginFromUrl(
                builtinPluginUrl(entry, window.location.origin, import.meta.env.BASE_URL || "/"),
            );
            reportInstalled(record);
        });

    const handleToggle = (plugin: PluginRecord, enabled: boolean) =>
        run(`toggle-${plugin.id}`, async () => {
            const next = await setPluginEnabled(plugin.id, enabled);
            if (enabled) {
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

    const footer = (
        <div className="plugins-footer">
            <span className="plugins-footer__count">{__t("已安装 {count} 个插件", { count: plugins.length })}</span>
            <Button size="sm" onClick={onClose} data-testid="plugin-close">
                {__t("关闭")}
            </Button>
        </div>
    );

    return (
        <Dialog
            open={open}
            title={__t("插件")}
            onClose={onClose}
            width={640}
            height={680}
            className="plugins-dialog"
            bodyClassName="plugins-dialog__body"
            footer={footer}
            testId="dialog-addons"
            closeOnEsc={busy === null}
        >
            <div className="plugins">
                <div className="plugins-head">
                    <h2 className="plugins-head__title">{__t("插件")}</h2>
                    <p className="plugins-head__lead">
                        {__t("在此管理浏览器 JS 插件（单文件 ES module）。插件在页面内运行，安装或启用后立即生效。")}
                    </p>
                </div>

                <div className="plugins-notice" role="note" data-testid="plugin-desktop-notice">
                    <div className="plugins-notice__title">{__t("Anki 桌面版插件无法在浏览器中运行")}</div>
                    <p className="plugins-notice__text">
                        {__t(
                            "桌面插件依赖 Python 与 Qt（PyQt/QtWebEngine）及桌面 API，浏览器不能执行 Python 代码，也无法加载 .ankiaddon 压缩包；因此无法复用桌面插件生态。此处仅支持浏览器 JS 插件。",
                        )}{" "}
                        <a
                            className="plugins-notice__link"
                            href="/docs/PLUGINS.md"
                            target="_blank"
                            rel="noopener noreferrer"
                            data-testid="plugin-docs-link"
                        >
                            {__t("查看插件说明（docs/PLUGINS.md）")}
                        </a>
                    </p>
                </div>

                <div className="plugins-install">
                    <div className="plugins-install__row">
                        <label
                            className={cn("ui-btn", "ui-btn--sm", "plugins-file-btn", busy !== null && "is-disabled")}
                            aria-disabled={busy !== null}
                        >
                            <span className="ui-btn__label">{__t("安装本地插件…")}</span>
                            <input
                                type="file"
                                accept=".js,.mjs,text/javascript,application/javascript"
                                className="plugins-file__input"
                                data-testid="plugin-install-file"
                                disabled={busy !== null}
                                aria-label={__t("选择本地插件文件")}
                                onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = "";
                                    if (file) void handleFile(file);
                                }}
                            />
                        </label>
                        <span className="plugins-install__hint">
                            {__t("支持 .js / .mjs 单文件；.ankiaddon / .zip / .py 会被拒绝。")}
                        </span>
                    </div>
                    <div className="plugins-install__row plugins-install__row--url">
                        <Input
                            inputSize="sm"
                            className="plugins-url-input"
                            type="url"
                            value={url}
                            onChange={(e) => setUrl(e.target.value)}
                            placeholder={__t("插件脚本 URL，例如 https://example.com/plugin.js")}
                            aria-label={__t("插件脚本 URL")}
                            data-testid="plugin-url-input"
                            disabled={busy !== null}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                    e.preventDefault();
                                    void handleUrl();
                                }
                            }}
                        />
                        <Button
                            size="sm"
                            variant="primary"
                            onClick={() => void handleUrl()}
                            disabled={busy !== null || url.trim() === ""}
                            data-testid="plugin-install-url"
                        >
                            {__t("从 URL 安装")}
                        </Button>
                    </div>
                    <div className="plugins-install__warn">
                        {__t("安全提示：插件拥有与页面相同的完整 JavaScript 权限，可读取本页数据；请只安装你信任的代码。")}
                    </div>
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

                <div className="plugins-catalog" data-testid="plugin-catalog">
                    <div className="plugins-catalog__head">
                        <h3 className="plugins-catalog__title">{__t("Anki Web NG 自制插件（非 Anki 官方）")}</h3>
                        <p className="plugins-catalog__note">
                            {__t("以下插件由 Anki Web NG 项目自制，是桌面插件的非官方网页版复刻，与 Anki 官方及原作者无关；点击即可安装。")}
                        </p>
                    </div>
                    <div className="plugins-catalog__list">
                        {BUILTIN_PLUGINS.map((entry) => {
                            const installed = isBuiltinPluginInstalled(entry, plugins);
                            const key = `builtin-${entry.slug}`;
                            return (
                                <div
                                    className="plugins-catalog__item"
                                    data-testid={`plugin-catalog-item-${entry.slug}`}
                                    key={entry.slug}
                                >
                                    <div className="plugins-catalog__info">
                                        <div className="plugins-catalog__name">{entry.name}</div>
                                        <div className="plugins-catalog__desc">{__t(entry.description)}</div>
                                        <div className="plugins-catalog__meta">
                                            {__t("对应桌面原插件：{original}", { original: entry.original })}
                                        </div>
                                    </div>
                                    <Button
                                        size="sm"
                                        variant={installed ? undefined : "primary"}
                                        disabled={busy !== null || installed}
                                        onClick={() => void handleBuiltin(entry)}
                                        data-testid={`plugin-catalog-install-${entry.slug}`}
                                    >
                                        {installed ? __t("已安装") : busy === key ? __t("安装中…") : __t("安装")}
                                    </Button>
                                </div>
                            );
                        })}
                    </div>
                </div>

                <div className="plugins-list" data-testid="plugin-list">
                    {plugins.length === 0 ? (
                        <div className="plugins-empty" data-testid="plugin-empty">
                            <div className="plugins-empty__title">{__t("尚未安装任何插件")}</div>
                            <div className="plugins-empty__text">
                                {__t("点击「安装本地插件…」选择 .js/.mjs 文件、从 URL 安装，或从上方 Anki Web NG 自制插件列表安装。")}
                            </div>
                        </div>
                    ) : (
                        plugins.map((plugin) => {
                            const error = getPluginError(plugin.id);
                            return (
                                <div className="plugins-item" data-testid={`plugin-item-${plugin.id}`} key={plugin.id}>
                                    <div className="plugins-item__main">
                                        <div className="plugins-item__head">
                                            <span className="plugins-item__name">{plugin.name}</span>
                                            <span className="plugins-item__version" data-testid={`plugin-version-${plugin.id}`}>
                                                v{plugin.version}
                                            </span>
                                            {plugin.author ? (
                                                <span className="plugins-item__author">
                                                    {__t("作者：{author}", { author: plugin.author })}
                                                </span>
                                            ) : null}
                                            <span
                                                className={cn(
                                                    "plugins-item__state",
                                                    !plugin.enabled && "plugins-item__state--off",
                                                )}
                                            >
                                                {plugin.enabled ? __t("已启用") : __t("已禁用")}
                                            </span>
                                        </div>
                                        {plugin.description ? (
                                            <div className="plugins-item__desc">{plugin.description}</div>
                                        ) : null}
                                        {error ? (
                                            <div
                                                className="plugins-item__error"
                                                role="alert"
                                                data-testid={`plugin-error-${plugin.id}`}
                                            >
                                                {__t("加载失败：{message}", { message: error })}
                                            </div>
                                        ) : null}
                                    </div>
                                    <div className="plugins-item__actions">
                                        <label
                                            className="plugins-switch"
                                            title={plugin.enabled ? __t("点击禁用") : __t("点击启用")}
                                        >
                                            <input
                                                type="checkbox"
                                                className="plugins-switch__input"
                                                checked={plugin.enabled}
                                                disabled={busy !== null}
                                                onChange={(e) => void handleToggle(plugin, e.target.checked)}
                                                data-testid={`plugin-toggle-${plugin.id}`}
                                                aria-label={__t("启用插件「{name}」", { name: plugin.name })}
                                            />
                                            <span className="plugins-switch__track" aria-hidden="true">
                                                <span className="plugins-switch__thumb" />
                                            </span>
                                        </label>
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            onClick={() => void handleReload(plugin)}
                                            disabled={busy !== null || !plugin.enabled}
                                            data-testid={`plugin-reload-${plugin.id}`}
                                        >
                                            {__t("重载")}
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="danger"
                                            onClick={() => void handleDelete(plugin)}
                                            disabled={busy !== null}
                                            data-testid={`plugin-delete-${plugin.id}`}
                                        >
                                            {__t("删除")}
                                        </Button>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>
            </div>
        </Dialog>
    );
}

export default AddonsDialog;
