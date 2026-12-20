import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button, Checkbox, CloseIcon, Dialog, HelpIcon, Input, Select, Tabs } from "../../ui";
import type { SelectOption, TabItem } from "../../ui";
import { LOCALES, getLanguage, setLanguage } from "@/i18n";
import { getDistractionPrefs, getThemePreference, setDistractionPrefs, setTheme } from "@/appearance";
import type { DistractionPrefs, ThemePreference } from "@/appearance";
import {
    DEFAULT_RELAY_URL,
    DEFAULT_TARGET_URL,
    formatSyncTime,
    getSyncAccount,
    login,
    logout,
    openMediaLog,
    refreshSyncAccount,
    getSyncPrefs,
    setAutoSyncPrefs,
    setSyncPrefs,
    subscribeSyncPrefs,
    syncNow,
    useSyncRuntime,
} from "@/features/sync";
import type { SyncPrefs } from "@/features/sync";
import { getCheckUpdatesPref, setCheckUpdatesPref } from "./localPrefs";
import { getWindowsMode, setWindowsMode, type WindowsMode } from "@/app/screenRoutes";
import { ErrorBanner, LoadingPane, Notice, NumberInput, OptionRow } from "./common";
import {
    errorText,
    getPreferences,
    savePreferences,
    type EditingPreferences,
    type Preferences,
    type ReviewingPreferences,
    type SchedulingPreferences,
} from "./data";
import "./options.css";

export interface PreferencesDialogProps {
    open: boolean;
    onClose: () => void;
}

const TAB_ITEMS: TabItem[] = [
    { id: "display", label: "显示" },
    { id: "review", label: "复习" },
    { id: "editing", label: "编辑" },
    { id: "sync", label: "同步" },
    { id: "backups", label: "备份" },
    { id: "thirdParty", label: "第三方服务" },
    { id: "experimental", label: "实验功能" },
];

const THEME_OPTIONS: SelectOption[] = [
    { value: "system", label: "跟随系统" },
    { value: "light", label: "浅色" },
    { value: "dark", label: "深色" },
];

const ZOOM_STORAGE_KEY = "ankiweb-ng.zoom";
const ZOOM_MIN = 50;
const ZOOM_MAX = 300;
const ZOOM_STEP = 10;

function clampZoom(value: number): number {
    if (!Number.isFinite(value)) return 100;
    return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value)));
}

function readStoredZoom(): string {
    try {
        const stored = window.localStorage.getItem(ZOOM_STORAGE_KEY);
        if (stored && /^\d+$/.test(stored)) {
            const n = Number(stored);
            if (n >= ZOOM_MIN && n <= ZOOM_MAX) return String(n);
        }
    } catch {
        /* storage unavailable */
    }
    return "100";
}

function applyZoom(value: string): void {
    try {
        const zoom = clampZoom(Number(value));
        const root = document.documentElement;
        if (zoom === 100) root.style.removeProperty("zoom");
        else root.style.setProperty("zoom", zoom + "%");
    } catch {
        /* ignore */
    }
}

// Restore the browser-only interface scale as early as this module loads.
if (typeof window !== "undefined" && typeof document !== "undefined") {
    applyZoom(readStoredZoom());
}


/* ---- Review-tab local settings (profile-level in desktop Anki) ----------- */
const REVIEW_LOCAL_STORAGE_KEY = "ankiweb-ng.reviewPrefs";
const ANSWER_KEYS = [
    { id: "again", label: "重来" },
    { id: "hard", label: "困难" },
    { id: "good", label: "良好" },
    { id: "easy", label: "简单" },
] as const;
type AnswerKeyId = (typeof ANSWER_KEYS)[number]["id"];
interface ReviewLocalPrefs {
    answerKeys: Record<AnswerKeyId, string>;
    spacebarRatesCard: boolean;
}
const DEFAULT_REVIEW_LOCAL_PREFS: ReviewLocalPrefs = {
    answerKeys: { again: "1", hard: "2", good: "3", easy: "4" },
    spacebarRatesCard: false,
};

function readReviewLocalPrefs(): ReviewLocalPrefs {
    try {
        const raw = window.localStorage.getItem(REVIEW_LOCAL_STORAGE_KEY);
        if (!raw) return { answerKeys: { ...DEFAULT_REVIEW_LOCAL_PREFS.answerKeys }, spacebarRatesCard: false };
        const data = JSON.parse(raw) as { answerKeys?: Partial<Record<AnswerKeyId, string>>; spacebarRatesCard?: boolean };
        const keys = { ...DEFAULT_REVIEW_LOCAL_PREFS.answerKeys };
        for (const { id } of ANSWER_KEYS) {
            if (typeof data?.answerKeys?.[id] === "string") keys[id] = data.answerKeys[id]!;
        }
        return {
            answerKeys: keys,
            spacebarRatesCard: typeof data?.spacebarRatesCard === "boolean" ? data.spacebarRatesCard : false,
        };
    } catch {
        return { answerKeys: { ...DEFAULT_REVIEW_LOCAL_PREFS.answerKeys }, spacebarRatesCard: false };
    }
}

function writeReviewLocalPrefs(next: ReviewLocalPrefs): void {
    try {
        window.localStorage.setItem(REVIEW_LOCAL_STORAGE_KEY, JSON.stringify(next));
    } catch {
        /* storage unavailable */
    }
}

/* ---- Self-hosted sync server (desktop: profile manager custom_sync_url) --- */
const CUSTOM_SYNC_URL_KEY = "ankiweb-ng.customSyncUrl";

function readStoredCustomSyncUrl(): string {
    try {
        const stored = window.localStorage.getItem(CUSTOM_SYNC_URL_KEY);
        if (stored && stored.trim()) return stored;
    } catch {
        /* storage unavailable */
    }
    return DEFAULT_TARGET_URL;
}

function writeStoredCustomSyncUrl(value: string): void {
    try {
        if (value.trim()) window.localStorage.setItem(CUSTOM_SYNC_URL_KEY, value);
        else window.localStorage.removeItem(CUSTOM_SYNC_URL_KEY);
    } catch {
        /* storage unavailable */
    }
}

const DEFAULT_DECK_MODE_OPTIONS: SelectOption[] = [
    { value: "current", label: "添加卡片时，默认加入当前牌组" },
    { value: "noteType", label: "添加卡片时，根据笔记模板自动选择牌组" },
];

const HELP_URL = "https://docs.ankiweb.net/preferences.html";

/** Group inside a preferences tab: bold title + rule, matching 26.11. */
function PrefGroup({ title, children }: { title: ReactNode; children: ReactNode }) {
    return (
        <section className="prefs-group">
            <h3 className="prefs-group__title">{title}</h3>
            <div className="prefs-group__body">{children}</div>
        </section>
    );
}

export function PreferencesDialog({ open, onClose }: PreferencesDialogProps) {
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [reloadTick, setReloadTick] = useState(0);
    const [prefs, setPrefs] = useState<Preferences | null>(null);
    const [baseline, setBaseline] = useState<string | null>(null);
    const [tab, setTab] = useState("display");
    const [saving, setSaving] = useState(false);
    const [closing, setClosing] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const closingRef = useRef(false);
    const saveSeq = useRef(0);

    // Browser-level preferences: language (reload required), theme (live), zoom (live, localStorage).
    const [language, setLanguageCode] = useState<string>(() => getLanguage());
    const [initialLanguage, setInitialLanguage] = useState<string>(() => getLanguage());
    const [theme, setThemePreference] = useState<ThemePreference>(() => getThemePreference());
    const [zoom, setZoomValue] = useState<string>(() => readStoredZoom());
    const [syncTargetUrl, setSyncTargetUrl] = useState<string>(() => readStoredCustomSyncUrl());

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setLoading(true);
        setLoadError(null);
        setPrefs(null);
        setBaseline(null);
        setSaveError(null);
        setSaving(false);
        setClosing(false);
        closingRef.current = false;
        setTab("display");
        const lang = getLanguage();
        setLanguageCode(lang);
        setInitialLanguage(lang);
        setThemePreference(getThemePreference());
        setZoomValue(readStoredZoom());
        setSyncTargetUrl(getSyncAccount()?.targetUrl || readStoredCustomSyncUrl());
        getPreferences()
            .then((loaded) => {
                if (cancelled) return;
                setPrefs(loaded);
                setBaseline(JSON.stringify(loaded));
            })
            .catch((err) => {
                if (!cancelled) setLoadError(errorText(err));
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [open, reloadTick]);

    const setScheduling = useCallback((patch: Partial<SchedulingPreferences>) => {
        setPrefs((p) => (p ? { ...p, scheduling: { ...p.scheduling, ...patch } } : p));
        setSaveError(null);
    }, []);

    const setReviewing = useCallback((patch: Partial<ReviewingPreferences>) => {
        setPrefs((p) => (p ? { ...p, reviewing: { ...p.reviewing, ...patch } } : p));
        setSaveError(null);
    }, []);

    const setEditing = useCallback((patch: Partial<EditingPreferences>) => {
        setPrefs((p) => (p ? { ...p, editing: { ...p.editing, ...patch } } : p));
        setSaveError(null);
    }, []);

    const setBackups = useCallback((patch: Partial<Preferences["backups"]>) => {
        setPrefs((p) => (p ? { ...p, backups: { ...p.backups, ...patch } } : p));
        setSaveError(null);
    }, []);

    /**
     * 26.11 semantics (core/qt/aqt/preferences.py): there is no Save button —
     * collection preferences are written as each control changes (debounced
     * here) and any pending change is flushed before the dialog closes. If the
     * language was changed, the page reloads on close to re-initialise core.
     */
    useEffect(() => {
        if (!open || loading || closingRef.current || !prefs || baseline == null) return;
        const serialized = JSON.stringify(prefs);
        if (serialized === baseline) return;
        const timer = window.setTimeout(() => {
            if (closingRef.current) return;
            const snapshot = prefs;
            const serializedSnapshot = serialized;
            const seq = ++saveSeq.current;
            setSaving(true);
            setSaveError(null);
            savePreferences(snapshot)
                .then(() => {
                    if (seq === saveSeq.current) {
                        setBaseline(serializedSnapshot);
                        setSaving(false);
                    }
                })
                .catch((err) => {
                    if (seq === saveSeq.current) {
                        setSaving(false);
                        setSaveError(`保存失败：${errorText(err)}`);
                    }
                });
        }, 350);
        return () => window.clearTimeout(timer);
    }, [open, loading, prefs, baseline]);

    const commitAndClose = useCallback(async () => {
        if (closingRef.current) return;
        closingRef.current = true;
        if (!prefs) {
            closingRef.current = false;
            if (language !== initialLanguage) {
                window.location.reload();
                return;
            }
            onClose();
            return;
        }
        const dirty = baseline == null || JSON.stringify(prefs) !== baseline;
        if (dirty) {
            setSaveError(null);
            setSaving(true);
            setClosing(true);
            try {
                await savePreferences(prefs);
                setBaseline(JSON.stringify(prefs));
            } catch (err) {
                closingRef.current = false;
                setSaving(false);
                setClosing(false);
                setSaveError(`保存失败：${errorText(err)}`);
                return;
            }
            setSaving(false);
        }
        setClosing(false);
        if (language !== initialLanguage) {
            window.location.reload();
            return;
        }
        onClose();
    }, [prefs, baseline, language, initialLanguage, onClose]);

    const requestClose = () => {
        if (closingRef.current) return;
        if (loading || !prefs) {
            if (!loading && language !== initialLanguage) {
                window.location.reload();
                return;
            }
            onClose();
            return;
        }
        void commitAndClose();
    };

    const openHelp = () => {
        try {
            window.open(HELP_URL, "_blank", "noopener,noreferrer");
        } catch {
            /* ignore popup failures */
        }
    };

    // ---- browser-level preferences -----------------------------------------
    const handleLanguageChange = (code: string) => {
        // Persist immediately; the page reloads when the dialog closes.
        setLanguage(code);
        setLanguageCode(code);
        setSaveError(null);
    };

    const handleThemeChange = (value: string) => {
        const next: ThemePreference = value === "light" || value === "dark" || value === "system" ? value : "system";
        setTheme(next);
        setThemePreference(next);
    };

    const handleSyncTargetUrlChange = (value: string) => {
        setSyncTargetUrl(value);
        writeStoredCustomSyncUrl(value);
    };

    const handleZoomChange = (value: string) => {
        const next = String(clampZoom(Number(value)));
        try {
            window.localStorage.setItem(ZOOM_STORAGE_KEY, next);
        } catch {
            /* storage unavailable */
        }
        applyZoom(next);
        setZoomValue(next);
    };

    const footer = (
        <div className="opts-footer opts-footer--prefs">
            <div className="opts-footer__left">
                <Button
                    size="sm"
                    icon={<HelpIcon size={14} />}
                    onClick={openHelp}
                    title="打开 Anki 手册（首选项）"
                    data-testid="preferences-help"
                >
                    帮助
                </Button>
            </div>
            <div className="opts-footer__hint">部分设置将在重启 Anki 后生效</div>
            <div className="opts-footer__right">
                <Button
                    icon={<CloseIcon size={12} />}
                    onClick={requestClose}
                    disabled={closing}
                    data-testid="preferences-close"
                >
                    关闭
                </Button>
            </div>
        </div>
    );

    return (
        <Dialog
            open={open}
            title="设置"
            onClose={requestClose}
            width="min(1000px, 94vw)"
            height="min(860px, 90vh)"
            className="opts-dialog opts-dialog--prefs"
            bodyClassName="opts-dialog__body opts-prefs__body"
            footer={footer}
            testId="preferences-dialog"
            closeOnEsc={!closing}
        >
            {loading ? (
                <LoadingPane label="正在加载设置…" />
            ) : loadError ? (
                <div className="opts-panel__state">
                    <ErrorBanner
                        message={`无法加载设置：${loadError}`}
                        onRetry={() => setReloadTick((n) => n + 1)}
                    />
                </div>
            ) : !prefs ? (
                <div className="opts-panel__state">
                    <Notice tone="info">没有可显示的设置。</Notice>
                </div>
            ) : (
                <div className="opts-prefs">
                    {saveError ? (
                        <div className="opts-prefs__error">
                            <ErrorBanner message={saveError} />
                        </div>
                    ) : null}
                    <Tabs
                        items={TAB_ITEMS}
                        value={tab}
                        onChange={(id) => {
                            setTab(id);
                            setSaveError(null);
                        }}
                        className="opts-tabs opts-tabs--prefs"
                        fill
                        ariaLabel="设置"
                    >
                        {tab === "display" ? (
                            <DisplayTab
                                language={language}
                                onLanguageChange={handleLanguageChange}
                                theme={theme}
                                onThemeChange={handleThemeChange}
                                zoom={zoom}
                                onZoomChange={handleZoomChange}
                            />
                        ) : null}
                        {tab === "review" ? (
                            <ReviewTab
                                scheduling={prefs.scheduling}
                                reviewing={prefs.reviewing}
                                editing={prefs.editing}
                                onScheduling={setScheduling}
                                onReviewing={setReviewing}
                                onEditing={setEditing}
                            />
                        ) : null}
                        {tab === "editing" ? (
                            <EditingTab editing={prefs.editing} onEditing={setEditing} />
                        ) : null}
                        {tab === "sync" ? <SyncTab targetUrl={syncTargetUrl} onTargetUrlChange={handleSyncTargetUrlChange} /> : null}
                        {tab === "backups" ? (
                            <BackupsTab backups={prefs.backups} onBackups={setBackups} />
                        ) : null}
                        {tab === "thirdParty" ? <ThirdPartyTab /> : null}
                        {tab === "experimental" ? <ExperimentalTab /> : null}
                    </Tabs>
                    {tab === "sync" ? (
                        <div className="prefs-sync-custom-url" data-testid="prefs-sync-custom-url-row">
                            <span className="prefs-inline-row__label">自托管同步服务器</span>
                            <Input
                                type="text"
                                value={syncTargetUrl}
                                placeholder="供进阶用户使用（详情请参阅使用手册）"
                                aria-label="自托管同步服务器"
                                data-testid="pref-sync-custom-url"
                                onChange={(e) => handleSyncTargetUrlChange(e.target.value)}
                            />
                        </div>
                    ) : null}
                </div>
            )}
        </Dialog>
    );
}

/* ==========================================================================
 * 显示
 * ========================================================================== */

/** 26.11 preferences spin box: number input with stacked up/down arrows and a % suffix. */
function ZoomSpinBox({ value, onChange }: { value: string; onChange: (value: string) => void }) {
    const [text, setText] = useState(value);
    const lastProp = useRef(value);
    useEffect(() => {
        if (value !== lastProp.current) {
            lastProp.current = value;
            setText(value);
        }
    }, [value]);
    const commit = (raw: string, normalize: boolean) => {
        if (raw.trim() === "" || !Number.isFinite(Number(raw))) {
            if (normalize) setText(value);
            return;
        }
        const next = String(clampZoom(Number(raw)));
        if (normalize) setText(next);
        if (next !== value) {
            lastProp.current = next;
            onChange(next);
        }
    };
    const stepBy = (delta: number) => {
        const next = String(clampZoom((Number(value) || 100) + delta));
        if (next === value) return;
        lastProp.current = next;
        setText(next);
        onChange(next);
    };
    return (
        <span className="prefs-spin">
            <input
                type="number"
                className="prefs-spin__input"
                value={text}
                min={ZOOM_MIN}
                max={ZOOM_MAX}
                step={ZOOM_STEP}
                aria-label="界面缩放"
                data-testid="pref-zoom"
                onChange={(e) => {
                    setText(e.target.value);
                    commit(e.target.value, false);
                }}
                onBlur={(e) => commit(e.target.value, true)}
            />
            <span className="prefs-spin__suffix" aria-hidden="true">
                %
            </span>
            <span className="prefs-spin__buttons">
                <button
                    type="button"
                    className="prefs-spin__btn"
                    aria-label="增大界面缩放"
                    data-testid="pref-zoom-up"
                    onClick={() => stepBy(ZOOM_STEP)}
                >
                    <svg width="8" height="5" viewBox="0 0 8 5" aria-hidden="true">
                        <path d="M1 4l3-3 3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                    </svg>
                </button>
                <button
                    type="button"
                    className="prefs-spin__btn"
                    aria-label="减小界面缩放"
                    data-testid="pref-zoom-down"
                    onClick={() => stepBy(-ZOOM_STEP)}
                >
                    <svg width="8" height="5" viewBox="0 0 8 5" aria-hidden="true">
                        <path d="M1 1l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                    </svg>
                </button>
            </span>
        </span>
    );
}

function DisplayTab({
    language,
    onLanguageChange,
    theme,
    onThemeChange,
    zoom,
    onZoomChange,
}: {
    language: string;
    onLanguageChange: (code: string) => void;
    theme: ThemePreference;
    onThemeChange: (value: string) => void;
    zoom: string;
    onZoomChange: (value: string) => void;
}) {
    const [windowsMode, setWindowsModeState] = useState<WindowsMode>(() => getWindowsMode());
    const handleWindowsModeChange = (value: WindowsMode) => {
        setWindowsMode(value);
        setWindowsModeState(value);
    };
    const languageOptions = useMemo<SelectOption[]>(
        () => LOCALES.map((locale) => ({ value: locale.code, label: locale.nativeName })),
        [],
    );
    const [distractions, setDistractions] = useState<DistractionPrefs>(() => getDistractionPrefs());
    const updateDistraction = (patch: Partial<DistractionPrefs>) => {
        setDistractions(setDistractionPrefs(patch));
    };
    const [checkUpdates, setCheckUpdates] = useState<boolean>(() => getCheckUpdatesPref());
    const toggleCheckUpdates = (value: boolean) => {
        setCheckUpdatesPref(value);
        setCheckUpdates(value);
    };
    const resetWindowSizes = () => {
        try {
            for (const key of Object.keys(window.localStorage)) {
                if (/^ankiweb-ng\.(zoom|window)/i.test(key)) window.localStorage.removeItem(key);
            }
        } catch {
            /* storage unavailable */
        }
        onZoomChange("100");
    };
    return (
        <div className="opts-tab opts-tab--prefs" data-testid="preferences-tab-display">
            <PrefGroup title="通用">
                <OptionRow
                    label="语言"
                    title="更改界面语言后，关闭设置时页面将重新加载以应用新语言；Anki 核心也会使用对应的语言。"
                >
                    <Select
                        options={languageOptions}
                        value={language}
                        onChange={(e) => onLanguageChange(e.target.value)}
                        aria-label="语言"
                        data-testid="pref-language"
                    />
                </OptionRow>
                <OptionRow
                    label="打开新窗口的方式"
                    title="添加、浏览、统计和牌组选项在按下快捷键或点击按钮时如何打开。页内窗口不重新加载页面，打开更快；独立浏览器窗口可移到其他屏幕。"
                >
                    <Select
                        options={[
                            { value: "popup", label: "独立浏览器窗口（可移到其他屏幕，但首次打开需加载应用）" },
                            { value: "inapp", label: "页内窗口（更快，不重新加载页面，但位于当前窗口内）" },
                        ]}
                        value={windowsMode}
                        onChange={(e) => handleWindowsModeChange(e.target.value === "inapp" ? "inapp" : "popup")}
                        aria-label="打开新窗口的方式"
                        data-testid="pref-windows-mode"
                    />
                </OptionRow>
                <OptionRow label="显示驱动" title="纯浏览器版本使用浏览器的图形加速，无法选择桌面端显示驱动。">
                    <Select
                        options={[{ value: "default", label: "OpenGL（默认）" }]}
                        value="default"
                        disabled
                        aria-label="显示驱动"
                        data-testid="pref-video-driver"
                    />
                </OptionRow>
            </PrefGroup>
            <PrefGroup title="更新">
                <div className="opts-checks">
                    <Checkbox
                        label={<span title="启动时自动检查 Anki 新版本（仅保存于当前浏览器）；手动「帮助 > 检查更新」始终可用。">检查程序更新</span>}
                        checked={checkUpdates}
                        onChange={(e) => toggleCheckUpdates(e.target.checked)}
                        data-testid="pref-check-updates"
                    />
                    <Checkbox
                        label={<span title="浏览器版本没有插件商店与插件自动更新机制，因此此项仅作说明，无法启用。">检查插件更新</span>}
                        checked
                        disabled
                        data-testid="pref-check-addon-updates"
                    />
                </div>
            </PrefGroup>
            <PrefGroup title="用户界面">
                <OptionRow label="主题" title="选择浅色、深色或跟随系统；更改会立即生效并保存。">
                    <Select
                        options={THEME_OPTIONS}
                        value={theme}
                        onChange={(e) => onThemeChange(e.target.value)}
                        aria-label="主题"
                        data-testid="pref-theme"
                    />
                </OptionRow>
                <OptionRow label="风格" title="浏览器版固定使用 Anki 风格的界面样式。">
                    <Select
                        options={[{ value: "anki", label: "Anki" }]}
                        value="anki"
                        disabled
                        aria-label="风格"
                    />
                </OptionRow>
                <OptionRow label="界面缩放" title="调整整个界面的显示比例（仅保存在当前浏览器中；更改立即生效）。">
                    <ZoomSpinBox value={zoom} onChange={onZoomChange} />
                </OptionRow>
                <button
                    type="button"
                    className="prefs-reset-window"
                    title="重置当前浏览器中保存的界面缩放与窗口相关偏好；不会更改集合内容。"
                    data-testid="pref-reset-window-sizes"
                    onClick={resetWindowSizes}
                >
                    重置窗口大小
                </button>
            </PrefGroup>
            <PrefGroup title="专心">
                <div className="opts-checks">
                    <Checkbox
                        label={<span title="复习时隐藏顶部菜单与工具栏。">复习时隐藏顶栏</span>}
                        checked={distractions.hideTopBar}
                        onChange={(e) => updateDistraction({ hideTopBar: e.target.checked })}
                        data-testid="pref-hide-top-bar"
                    />
                    <Checkbox
                        label={<span title="复习时隐藏底部按钮栏。">复习时隐藏底栏</span>}
                        checked={distractions.hideBottomBar}
                        onChange={(e) => updateDistraction({ hideBottomBar: e.target.checked })}
                        data-testid="pref-hide-bottom-bar"
                    />
                    <Checkbox
                        label={<span title="禁用用户界面的所有动画和过渡。">减少动效</span>}
                        checked={distractions.reduceMotion}
                        onChange={(e) => updateDistraction({ reduceMotion: e.target.checked })}
                        data-testid="pref-reduce-motion"
                    />
                    <Checkbox
                        label={<span title="使界面更紧凑/简约。">极简模式</span>}
                        checked={distractions.minimalist}
                        onChange={(e) => updateDistraction({ minimalist: e.target.checked })}
                        data-testid="pref-minimalist"
                    />
                </div>
            </PrefGroup>
        </div>
    );
}

/* ==========================================================================
 * 复习
 * ========================================================================== */

function ReviewTab({
    scheduling,
    reviewing,
    editing,
    onScheduling,
    onReviewing,
    onEditing,
}: {
    scheduling: SchedulingPreferences;
    reviewing: ReviewingPreferences;
    editing: EditingPreferences;
    onScheduling: (patch: Partial<SchedulingPreferences>) => void;
    onReviewing: (patch: Partial<ReviewingPreferences>) => void;
    onEditing: (patch: Partial<EditingPreferences>) => void;
}) {
    const learnAheadMins = Math.round(scheduling.learnAheadSecs / 60);
    const timeLimitMins = Math.round(reviewing.timeLimitSecs / 60);
    const [localPrefs, setLocalPrefs] = useState<ReviewLocalPrefs>(() => readReviewLocalPrefs());
    const updateLocal = (
        patch: Partial<Omit<ReviewLocalPrefs, "answerKeys">> & { answerKeys?: Partial<Record<AnswerKeyId, string>> },
    ) => {
        const next: ReviewLocalPrefs = {
            ...localPrefs,
            ...patch,
            answerKeys: { ...localPrefs.answerKeys, ...(patch.answerKeys ?? {}) },
        };
        writeReviewLocalPrefs(next);
        setLocalPrefs(next);
    };
    return (
        <div className="opts-tab opts-tab--prefs" data-testid="preferences-tab-review">
            <PrefGroup title="排程">
                <OptionRow label="次日起点" title="新的一天从凌晨几点开始计算（0–23 时）。">
                    <NumberInput
                        value={scheduling.rollover}
                        onChange={(v) => onScheduling({ rollover: Math.max(0, Math.min(23, Math.round(v))) })}
                        min={0}
                        max={23}
                        suffix="时"
                        className="opts-number--wide"
                        ariaLabel="次日起点"
                        testId="pref-rollover"
                    />
                </OptionRow>
                <OptionRow
                    label="提前学习的上限"
                    title="在学习界面中，提前多少分钟展示即将到期的学习卡片。"
                >
                    <NumberInput
                        value={learnAheadMins}
                        onChange={(v) => onScheduling({ learnAheadSecs: Math.round(v * 60) })}
                        min={0}
                        max={1440}
                        suffix="分钟"
                        className="opts-number--wide"
                        ariaLabel="提前学习的上限"
                        testId="pref-learn-ahead"
                    />
                </OptionRow>
                <OptionRow
                    label="提醒指定时间内的学习卡片数"
                    title="达到设定时间后提醒您，同时显示该时间段内已学习的卡片数。设为 0 以禁用。"
                >
                    <NumberInput
                        value={timeLimitMins}
                        onChange={(v) => onReviewing({ timeLimitSecs: Math.round(v * 60) })}
                        min={0}
                        max={1440}
                        suffix="分钟"
                        className="opts-number--wide"
                        ariaLabel="提醒指定时间内的学习卡片数"
                        testId="pref-time-limit"
                    />
                </OptionRow>
            </PrefGroup>
            <div className="prefs-two-col">
                <div className="prefs-col">
                    <PrefGroup title="复习">
                        <div className="opts-checks">
                            <Checkbox
                                label={<span title="在带有音频的卡片上显示播放按钮；关闭后仍可使用重播快捷键。">卡片上显示音频播放按钮</span>}
                                checked={!reviewing.hideAudioPlayButtons}
                                onChange={(e) => onReviewing({ hideAudioPlayButtons: !e.target.checked })}
                                data-testid="pref-show-play-buttons"
                            />
                            <Checkbox
                                label={<span title="回答卡片时立即停止正在播放的音频。">回答卡片时停止播放当前音频</span>}
                                checked={reviewing.interruptAudioWhenAnswering}
                                onChange={(e) => onReviewing({ interruptAudioWhenAnswering: e.target.checked })}
                                data-testid="pref-interrupt-audio"
                            />
                            <Checkbox
                                label={<span title="在复习界面显示剩余的新卡、学习中与待复习卡片数量。">显示剩余卡片数量</span>}
                                checked={reviewing.showRemainingDueCounts}
                                onChange={(e) => onReviewing({ showRemainingDueCounts: e.target.checked })}
                                data-testid="pref-show-remaining"
                            />
                            <Checkbox
                                label={
                                    <span title="在「重来」「困难」「良好」「简单」按钮上显示对应的下次复习间隔。">
                                        在回答按钮上显示下次复习时间
                                    </span>
                                }
                                checked={reviewing.showIntervalsOnButtons}
                                onChange={(e) => onReviewing({ showIntervalsOnButtons: e.target.checked })}
                                data-testid="pref-show-intervals"
                            />
                            <Checkbox
                                label={
                                    <span title="在复习界面按空格键（或回车键）评估卡片；设置在刷新后生效，仅保存在当前浏览器中，不随账户同步。">
                                        将空格键（或回车键）用于评估卡片
                                    </span>
                                }
                                checked={localPrefs.spacebarRatesCard}
                                onChange={(e) => updateLocal({ spacebarRatesCard: e.target.checked })}
                                data-testid="pref-spacebar-rates-card"
                            />
                            <Checkbox
                                label={
                                    <span title="在编辑器中自动把 LaTeX 公式渲染为图片。仅应信任您自己输入的 LaTeX 内容。">
                                        生成 LaTeX 图片（有安全风险）
                                    </span>
                                }
                                checked={editing.renderLatex}
                                onChange={(e) => onEditing({ renderLatex: e.target.checked })}
                                data-testid="pref-render-latex"
                            />
                        </div>
                        <Button
                            size="sm"
                            fullWidth
                            disabled
                            title="浏览器版本暂不支持配置 URL 协议。"
                            data-testid="pref-url-schemes"
                        >
                            URL 协议…
                        </Button>
                    </PrefGroup>
                </div>
                <div className="prefs-col">
                    <PrefGroup title="回答按键">
                        <div className="prefs-answer-keys">
                            {ANSWER_KEYS.map(({ id, label }) => (
                                <div className="opts-row prefs-answer-row" key={id}>
                                    <div className="opts-row__label">{label}</div>
                                    <div className="opts-row__control">
                                        <Input
                                            type="text"
                                            value={localPrefs.answerKeys[id]}
                                            maxLength={8}
                                            aria-label={label + "按键"}
                                            title="复习界面中用于评分对应按钮的按键；设置在刷新后生效，仅保存在当前浏览器中，不随账户同步。"
                                            data-testid={"pref-answer-key-" + id}
                                            onChange={(e) => updateLocal({ answerKeys: { [id]: e.target.value } })}
                                        />
                                    </div>
                                </div>
                            ))}
                        </div>
                    </PrefGroup>
                </div>
            </div>
        </div>
    );
}

/* ==========================================================================
 * 编辑
 * ========================================================================== */

function EditingTab({
    editing,
    onEditing,
}: {
    editing: EditingPreferences;
    onEditing: (patch: Partial<EditingPreferences>) => void;
}) {
    return (
        <div className="opts-tab opts-tab--prefs" data-testid="preferences-tab-editing">
            <PrefGroup title="编辑">
                <div className="opts-checks">
                    <Checkbox
                        label={<span title="将剪贴板中的图片以 PNG 格式保存，而不是保留原始格式（如 JPEG）。">以 PNG 格式粘贴图片</span>}
                        checked={editing.pasteImagesAsPng}
                        onChange={(e) => onEditing({ pasteImagesAsPng: e.target.checked })}
                        data-testid="pref-paste-png"
                    />
                    <Checkbox
                        label={
                            <span title="从网页或文档粘贴文本时，默认去除原有格式；按住 Shift 键粘贴则保留格式。">
                                若粘贴时未按住 Shift 键，则清除文本格式
                            </span>
                        }
                        checked={editing.pasteStripsFormatting}
                        onChange={(e) => onEditing({ pasteStripsFormatting: e.target.checked })}
                        data-testid="pref-paste-strip"
                    />
                </div>
                <OptionRow label="默认牌组" title="控制添加卡片时默认选择的牌组。">
                    <Select
                        options={DEFAULT_DECK_MODE_OPTIONS}
                        value={editing.addingDefaultsToCurrentDeck ? "current" : "noteType"}
                        onChange={(e) => onEditing({ addingDefaultsToCurrentDeck: e.target.value === "current" })}
                        aria-label="默认牌组"
                        data-testid="pref-default-deck-mode"
                    />
                </OptionRow>
            </PrefGroup>
            <PrefGroup title="浏览">
                <OptionRow
                    label="默认搜索文本"
                    title="打开浏览器时自动填入的搜索文本。"
                >
                    <Input
                        type="text"
                        value={editing.defaultSearchText}
                        placeholder="例如：'deck:current '"
                        aria-label="默认搜索文本"
                        data-testid="pref-default-search"
                        onChange={(e) => onEditing({ defaultSearchText: e.target.value })}
                    />
                </OptionRow>
                <div className="opts-checks">
                    <Checkbox
                        label={
                            <span title="搜索时忽略字母上的重音符号，例如搜索「cafe」也能找到「café」。">
                                搜索时忽略重音（速度较慢）
                            </span>
                        }
                        checked={editing.ignoreAccentsInSearch}
                        onChange={(e) => onEditing({ ignoreAccentsInSearch: e.target.checked })}
                        data-testid="pref-ignore-accents"
                    />
                </div>
            </PrefGroup>
        </div>
    );
}

/* ==========================================================================
 * 同步（接入 features/sync：登录 / 注销 / 立即同步）
 * ========================================================================== */

function SyncTab({
    targetUrl,
    onTargetUrlChange,
}: {
    targetUrl: string;
    onTargetUrlChange: (value: string) => void;
}) {
    const runtime = useSyncRuntime();
    // Subscribe with a locally held snapshot (getSyncPrefs returns a fresh clone,
    // which is not safe as a useSyncExternalStore getSnapshot result).
    const [syncPrefs, setSyncPrefsState] = useState<SyncPrefs>(() => getSyncPrefs());
    useEffect(() => subscribeSyncPrefs(() => setSyncPrefsState(getSyncPrefs())), []);
    const storedAccount = getSyncAccount();
    const account = storedAccount ?? runtime.account;
    const [formOpen, setFormOpen] = useState(false);
    const [username, setUsername] = useState(storedAccount?.username ?? "");
    const [password, setPassword] = useState("");
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [relayUrl, setRelayUrl] = useState(storedAccount?.relayUrl ?? DEFAULT_RELAY_URL);
    const [pending, setPending] = useState<"login" | "sync" | null>(null);
    const [localError, setLocalError] = useState<string | null>(null);
    const [localMessage, setLocalMessage] = useState<string | null>(null);

    useEffect(() => {
        refreshSyncAccount();
        const stored = getSyncAccount();
        if (stored) {
            setUsername(stored.username);
            setRelayUrl(stored.relayUrl);
        }
    }, []);

    const accountUsername = account?.username ?? null;
    const accountRelay = account?.relayUrl ?? null;
    useEffect(() => {
        if (!accountUsername) return;
        setUsername(accountUsername);
        if (accountRelay) setRelayUrl(accountRelay);
    }, [accountUsername, accountRelay]);

    const busy = pending !== null || runtime.busy || runtime.syncing || runtime.mediaSyncing;
    const errorMessage = localError ?? runtime.error;

    const handleLogin = async () => {
        if (busy) return;
        setLocalError(null);
        setLocalMessage(null);
        if (!username.trim() || !password) {
            setLocalError("请输入 AnkiWeb 用户名和密码。");
            return;
        }
        setPending("login");
        try {
            const result = await login({
                username: username.trim(),
                password,
                relayUrl: relayUrl.trim() || DEFAULT_RELAY_URL,
                targetUrl: targetUrl.trim() || DEFAULT_TARGET_URL,
            });
            if (!result.ok) {
                setLocalError(result.error ?? "登录失败，请检查用户名、密码与服务器设置。");
                return;
            }
            setPassword("");
            setFormOpen(false);
            setLocalMessage("登录成功。");
            refreshSyncAccount();
        } catch (err) {
            setLocalError(errorText(err));
        } finally {
            setPending(null);
        }
    };

    const handleLogout = () => {
        if (busy) return;
        setLocalError(null);
        setLocalMessage(null);
        logout();
        setPassword("");
        setLocalMessage("已注销同步账户。");
    };

    const handleSyncNow = async () => {
        if (busy) return;
        setLocalError(null);
        setLocalMessage(null);
        setPending("sync");
        try {
            const result = await syncNow({ syncMedia: syncPrefs.syncMedia, backgroundMedia: true });
            if (result.status === "synced" || result.status === "no-changes") {
                setLocalMessage(result.message ?? (result.status === "synced" ? "同步完成。" : "无更改需要同步。"));
                refreshSyncAccount();
            } else if (result.status === "full-sync-required") {
                setLocalError("同步需要完整同步（上传或下载）。请打开「工具 > 同步」对话框选择上传或下载。");
            } else if (result.status === "cancelled") {
                setLocalMessage("同步已取消。");
            } else {
                setLocalError(result.error ?? "同步失败，请稍后重试。");
            }
        } catch (err) {
            setLocalError(errorText(err));
        } finally {
            setPending(null);
        }
    };

    const lastSyncText = account
        ? account.lastSyncAt
            ? formatSyncTime(account.lastSyncAt)
            : "尚未同步"
        : "尚未同步";

    return (
        <div className="opts-tab opts-tab--prefs" data-testid="preferences-tab-sync">
            <PrefGroup title="同步">
                <div className="opts-checks">
                    <Checkbox
                        label={<span title="关闭后只同步卡片与笔记（集合），不同步媒体文件；手动与自动同步都会遵循此设置。">同时同步音频和图片</span>}
                        checked={syncPrefs.syncMedia}
                        onChange={(e) => setSyncPrefs({ syncMedia: e.target.checked })}
                        data-testid="pref-sync-media"
                    />
                    <Checkbox
                        label={<span title="打开与关闭牌组时自动与 AnkiWeb 同步（需已登录账户）。">账户启动和关闭时自动同步</span>}
                        checked={syncPrefs.autoOnOpen && syncPrefs.autoOnClose}
                        onChange={(e) => setAutoSyncPrefs({ autoOnOpen: e.target.checked, autoOnClose: e.target.checked })}
                        data-testid="pref-auto-sync"
                    />
                    <Checkbox
                        label={<span title="浏览器版本暂不支持定期同步媒体文件。">定期同步媒体文件</span>}
                        checked
                        disabled
                    />
                    <Checkbox
                        label={<span title="浏览器版本暂不支持强制单向覆盖；完整同步请在同步对话框中选择。">下次同步时，强制单向覆盖</span>}
                        disabled
                    />
                </div>
                <OptionRow label="网络超时" title="同步网络请求的超时时间（秒）。">
                    <NumberInput
                        value={60}
                        onChange={() => undefined}
                        min={5}
                        max={600}
                        suffix="秒"
                        disabled
                        className="opts-number--wide"
                        ariaLabel="网络超时"
                        testId="pref-sync-timeout"
                    />
                </OptionRow>
                <div className="prefs-row-end">
                    <Button size="sm" title="查看最近一次媒体同步的日志（需要同步媒体）。" data-testid="pref-sync-media-log" onClick={() => openMediaLog()}>
                        媒体日志
                    </Button>
                </div>
            </PrefGroup>

            {account ? (
                <PrefGroup title="AnkiWeb 账号">
                    <div className="opts-sync-account" data-testid="pref-sync-account">
                        <div className="opts-sync-account__row">
                            <span className="opts-sync-account__label">已登录账户</span>
                            <strong data-testid="pref-sync-username">{account.username}</strong>
                        </div>
                        <div className="opts-sync-account__row">
                            <span className="opts-sync-account__label">转发服务器</span>
                            <code data-testid="pref-sync-relay">{account.relayUrl}</code>
                        </div>
                        <div className="opts-sync-account__row">
                            <span className="opts-sync-account__label">同步服务器</span>
                            <code data-testid="pref-sync-target">{account.targetUrl}</code>
                        </div>
                        <div className="opts-sync-account__row">
                            <span className="opts-sync-account__label">上次同步</span>
                            <span>{lastSyncText}</span>
                        </div>
                        {runtime.syncing || runtime.mediaSyncing || runtime.message ? (
                            <div className="opts-sync-account__row">
                                <span className="opts-sync-account__label">当前状态</span>
                                <span role="status">{runtime.syncing || runtime.mediaSyncing ? runtime.message || "正在同步…" : runtime.message}</span>
                            </div>
                        ) : null}
                    </div>
                    <div className="opts-inline-actions">
                        <Button
                            variant="primary"
                            onClick={() => void handleSyncNow()}
                            disabled={busy}
                            data-testid="pref-sync-now"
                        >
                            {pending === "sync" || runtime.syncing || runtime.mediaSyncing ? "正在同步…" : "立即同步"}
                        </Button>
                        <Button onClick={handleLogout} disabled={busy} data-testid="pref-sync-logout">
                            注销
                        </Button>
                        {localMessage ? (
                            <span className="opts-inline-actions__hint" role="status" data-testid="pref-sync-message">
                                {localMessage}
                            </span>
                        ) : null}
                    </div>
                </PrefGroup>
            ) : (
                <PrefGroup title="AnkiWeb 账号">
                    <div className="prefs-inline-row">
                        <p className="prefs-inline-row__text">
                            AnkiWeb 是一项免费服务，可让您在设备之间保持抽认卡数据同步，并提供在设备损坏或丢失时恢复数据的方法。
                        </p>
                        {!formOpen ? (
                            <Button
                                size="sm"
                                onClick={() => {
                                    setFormOpen(true);
                                    setLocalError(null);
                                    setLocalMessage(null);
                                }}
                                data-testid="pref-sync-login-open"
                            >
                                登录
                            </Button>
                        ) : null}
                    </div>
                    {formOpen ? (
                        <>
                            <OptionRow label="用户名" title="AnkiWeb 账户用户名或邮箱。">
                                <Input
                                    type="text"
                                    value={username}
                                    autoComplete="username"
                                    placeholder="AnkiWeb 用户名或邮箱"
                                    aria-label="同步用户名"
                                    data-testid="pref-sync-username-input"
                                    onChange={(e) => {
                                        setUsername(e.target.value);
                                        setLocalError(null);
                                    }}
                                />
                            </OptionRow>
                            <OptionRow label="密码" title="AnkiWeb 账户密码或应用专用密码。">
                                <Input
                                    type="password"
                                    value={password}
                                    autoComplete="current-password"
                                    placeholder="密码"
                                    aria-label="同步密码"
                                    data-testid="pref-sync-password-input"
                                    onChange={(e) => {
                                        setPassword(e.target.value);
                                        setLocalError(null);
                                    }}
                                />
                            </OptionRow>
                            {showAdvanced ? (
                                <OptionRow
                                    label="转发服务器"
                                    title="同步请求经过的本地转发服务器地址。"
                                    hint="仅进阶用户需要修改；留空使用默认转发服务器。"
                                >
                                    <Input
                                        type="text"
                                        value={relayUrl}
                                        placeholder={DEFAULT_RELAY_URL}
                                        aria-label="转发服务器"
                                        data-testid="pref-sync-relay-input"
                                        onChange={(e) => setRelayUrl(e.target.value)}
                                    />
                                </OptionRow>
                            ) : null}
                            <div className="opts-inline-actions">
                                <Button
                                    variant="primary"
                                    onClick={() => void handleLogin()}
                                    disabled={busy}
                                    data-testid="pref-sync-login"
                                >
                                    {pending === "login" ? "正在登录…" : "登录"}
                                </Button>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setShowAdvanced((v) => !v)}
                                    data-testid="pref-sync-advanced"
                                >
                                    {showAdvanced ? "隐藏服务器设置" : "服务器设置…"}
                                </Button>
                                <Button
                                    size="sm"
                                    onClick={() => {
                                        setFormOpen(false);
                                        setPassword("");
                                        setLocalError(null);
                                    }}
                                    disabled={busy}
                                    data-testid="pref-sync-login-cancel"
                                >
                                    取消
                                </Button>
                                {localMessage ? (
                                    <span className="opts-inline-actions__hint" role="status" data-testid="pref-sync-message">
                                        {localMessage}
                                    </span>
                                ) : null}
                            </div>
                        </>
                    ) : null}
                </PrefGroup>
            )}

            {errorMessage ? (
                <Notice tone="error" testId="pref-sync-error">
                    {errorMessage}
                </Notice>
            ) : null}
        </div>
    );
}

/* ==========================================================================
 * 备份
 * ========================================================================== */

function BackupsTab({
    backups,
    onBackups,
}: {
    backups: Preferences["backups"];
    onBackups: (patch: Partial<Preferences["backups"]>) => void;
}) {
    return (
        <div className="opts-tab opts-tab--prefs" data-testid="preferences-tab-backups">
            <PrefGroup title="备份">
                <p className="prefs-text">
                    Anki 将自动备份您的集合。但为节省磁盘空间，将自动删除超过 2 天的备份。
                </p>
                <OptionRow label="自动备份的间隔时间（分钟）：" title="距离上次备份超过该分钟数后才会创建新的自动备份。">
                    <NumberInput
                        value={backups.minimumIntervalMins}
                        onChange={(v) => onBackups({ minimumIntervalMins: v })}
                        min={0}
                        max={1440}
                        className="opts-number--wide"
                        ariaLabel="自动备份的间隔时间"
                        testId="pref-backup-interval"
                    />
                </OptionRow>
                <OptionRow label="要保留的每日备份数量：" title="每天自动创建的备份保留份数。">
                    <NumberInput
                        value={backups.daily}
                        onChange={(v) => onBackups({ daily: v })}
                        min={0}
                        max={999}
                        className="opts-number--wide"
                        ariaLabel="要保留的每日备份数量"
                        testId="pref-backup-daily"
                    />
                </OptionRow>
                <OptionRow label="要保留的每周备份数量：" title="每周自动创建的备份保留份数。">
                    <NumberInput
                        value={backups.weekly}
                        onChange={(v) => onBackups({ weekly: v })}
                        min={0}
                        max={999}
                        className="opts-number--wide"
                        ariaLabel="要保留的每周备份数量"
                        testId="pref-backup-weekly"
                    />
                </OptionRow>
                <OptionRow label="要保留的每月备份数量：" title="每月自动创建的备份保留份数。">
                    <NumberInput
                        value={backups.monthly}
                        onChange={(v) => onBackups({ monthly: v })}
                        min={0}
                        max={999}
                        className="opts-number--wide"
                        ariaLabel="要保留的每月备份数量"
                        testId="pref-backup-monthly"
                    />
                </OptionRow>
                <p className="prefs-text prefs-text--muted">可通过「文件」&gt;「切换账户」恢复备份。</p>
            </PrefGroup>
            <PrefGroup title="注意">
                <p className="prefs-text">媒体文件不会被备份，为确保安全请定期备份 Anki 文件夹。</p>
            </PrefGroup>
        </div>
    );
}

/* ==========================================================================
 * 第三方服务 / 实验功能（占位）
 * ========================================================================== */

function ThirdPartyTab() {
    return (
        <div className="opts-tab opts-tab--prefs" data-testid="preferences-tab-third-party">
            <p className="prefs-text prefs-thirdparty-intro">
                第三方服务不隶属于 Anki，也不受 Anki 认可。使用这些服务可能需要付费。
            </p>
            <PrefGroup title="AnkiHub">
                <div className="prefs-inline-row">
                    <p className="prefs-inline-row__text">
                        AnkiHub 提供协作牌组编辑和其他学习工具。需要付费订阅才能访问某些功能。
                    </p>
                    <Button
                        size="sm"
                        disabled
                        title="浏览器版本暂不支持登录 AnkiHub 等第三方服务。"
                        data-testid="pref-ankihub-login"
                    >
                        登录
                    </Button>
                </div>
            </PrefGroup>
        </div>
    );
}

function ExperimentalTab() {
    return (
        <div className="opts-tab opts-tab--prefs" data-testid="preferences-tab-experimental">
            <div className="prefs-exp-warning" role="note">
                <strong>⚠ Experimental Features</strong>
                <span>
                    These features may change, break, or be removed without notice. Add-on compatibility is not guaranteed.
                    Use at your own risk.
                </span>
            </div>
            <div className="prefs-exp-card">
                <div className="prefs-exp-card__head">
                    <span className="prefs-exp-card__title">Note Editor Rework</span>
                    <Checkbox disabled aria-label="Note Editor Rework" />
                </div>
                <p className="prefs-exp-card__text">
                    Enables an experimental rework of the editor. You can also hold shift while opening the editor to
                    temporarily toggle this option on or off.
                </p>
                <a
                    className="prefs-exp-card__link"
                    href="https://forums.ankiweb.net/"
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    See forum post
                </a>
            </div>
        </div>
    );
}

export default PreferencesDialog;
