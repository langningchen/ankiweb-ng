import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Dialog, Input, cn } from "../../ui";
import { ErrorBanner, LoadingPane, Notice } from "./common";
import {
    createProfile,
    deleteProfile,
    errorText,
    getCurrentProfileId,
    listProfiles,
    openProfile,
    type ProfileInfo,
} from "./data";
import "./options.css";
import { emitPluginEvent } from "../plugins/runtime";

export interface ProfilesDialogProps {
    open: boolean;
    onClose: () => void;
    /**
     * Called after a profile has been opened/switched (or after the current
     * profile was deleted and another one was opened). The app should reload
     * its data from the newly opened collection.
     */
    onSwitched?: (profile: ProfileInfo) => void | Promise<void>;
}

type PromptMode = "list" | "add" | "delete";
type BusyKind = "open" | "add" | "delete" | null;

function validateProfileName(name: string): string | null {
    const trimmed = name.trim();
    if (!trimmed) return "名称不能为空。";
    if (trimmed === "addons21" || /[\\/:*?"<>|]/.test(trimmed)) return "名称包含无效字符。";
    return null;
}

export function ProfilesDialog({ open, onClose, onSwitched }: ProfilesDialogProps) {
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [reloadTick, setReloadTick] = useState(0);
    const [profiles, setProfiles] = useState<ProfileInfo[]>([]);
    const [currentId, setCurrentId] = useState<string | null>(null);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [mode, setMode] = useState<PromptMode>("list");
    const [name, setName] = useState("");
    const [nameError, setNameError] = useState<string | null>(null);
    const [busy, setBusy] = useState<BusyKind>(null);
    const [actionError, setActionError] = useState<string | null>(null);
    const [statusMessage, setStatusMessage] = useState<string | null>(null);
    const nameInputRef = useRef<HTMLInputElement>(null);

    const refresh = useCallback(async (preferId?: string | null) => {
        const list = await listProfiles();
        const current = getCurrentProfileId();
        setProfiles(list);
        setCurrentId(current);
        setSelectedId((prev) => {
            const wanted = preferId ?? prev;
            if (wanted && list.some((p) => p.id === wanted)) return wanted;
            if (current && list.some((p) => p.id === current)) return current;
            return list[0]?.id ?? null;
        });
        return { list, current };
    }, []);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setLoading(true);
        setLoadError(null);
        setProfiles([]);
        setCurrentId(null);
        setSelectedId(null);
        setMode("list");
        setName("");
        setNameError(null);
        setBusy(null);
        setActionError(null);
        setStatusMessage(null);
        refresh()
            .catch((err) => {
                if (!cancelled) setLoadError(errorText(err));
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [open, reloadTick, refresh]);

    useEffect(() => {
        if (mode === "add") {
            const timer = window.setTimeout(() => nameInputRef.current?.focus(), 0);
            return () => window.clearTimeout(timer);
        }
        return undefined;
    }, [mode]);

    const selected = profiles.find((p) => p.id === selectedId) ?? null;
    const currentProfile = profiles.find((p) => p.id === currentId) ?? null;

    const openProfileById = async (id: string | null) => {
        if (!id || busy) return;
        setActionError(null);
        setStatusMessage(null);
        setMode("list");
        setBusy("open");
        try {
            const profile = await openProfile(id);
            setCurrentId(profile.id);
            emitPluginEvent("profile:changed", { profileId: profile.id });
            if (onSwitched) {
                try {
                    await onSwitched(profile);
                } catch (err) {
                    setActionError(`已切换至账户「${profile.name}」，但重新加载界面失败：${errorText(err)}`);
                    return;
                }
            }
            onClose();
        } catch (err) {
            setActionError(`无法打开账户：${errorText(err)}`);
        } finally {
            setBusy(null);
        }
    };

    const startAdd = () => {
        setMode("add");
        setName("");
        setNameError(null);
        setActionError(null);
        setStatusMessage(null);
    };

    const cancelPrompt = () => {
        if (busy) return;
        setMode("list");
        setName("");
        setNameError(null);
    };

    const confirmAdd = async () => {
        if (busy) return;
        const trimmed = name.trim();
        const problem = validateProfileName(trimmed);
        if (problem) {
            setNameError(problem);
            return;
        }
        if (profiles.some((p) => p.name === trimmed)) {
            setNameError("名称已存在。");
            return;
        }
        setBusy("add");
        setActionError(null);
        try {
            const created = await createProfile(trimmed);
            await refresh(created.id);
            setMode("list");
            setName("");
            setNameError(null);
            setStatusMessage(`已创建账户「${created.name}」。点击「打开」即可切换。`);
        } catch (err) {
            setNameError(errorText(err));
        } finally {
            setBusy(null);
        }
    };

    const startDelete = () => {
        if (busy || !selected) return;
        setActionError(null);
        setStatusMessage(null);
        if (profiles.length < 2) {
            setActionError("请至少保留一个账户。");
            setMode("list");
            return;
        }
        setMode("delete");
    };

    const confirmDelete = async () => {
        if (busy || !selected) return;
        if (profiles.length < 2) {
            setActionError("请至少保留一个账户。");
            setMode("list");
            return;
        }
        const target = selected;
        const wasCurrent = target.id === currentId || getCurrentProfileId() === target.id;
        setBusy("delete");
        setActionError(null);
        setMode("list");
        try {
            await deleteProfile(target.id);
            const { list } = await refresh();
            let switched: ProfileInfo | null = null;
            if (wasCurrent) {
                const next = list.find((p) => p.id !== target.id) ?? list[0];
                if (next) {
                    switched = await openProfile(next.id);
                    setCurrentId(switched.id);
                    setSelectedId(switched.id);
                    emitPluginEvent("profile:changed", { profileId: switched.id });
                }
            }
            setStatusMessage(`已删除账户「${target.name}」。`);
            if (switched && onSwitched) {
                try {
                    await onSwitched(switched);
                } catch (err) {
                    setActionError(`已切换到账户「${switched.name}」，但重新加载界面失败：${errorText(err)}`);
                }
            }
        } catch (err) {
            setActionError(`无法删除账户：${errorText(err)}`);
        } finally {
            setBusy(null);
        }
    };

    const requestClose = () => {
        if (busy) return;
        onClose();
    };

    const footer = (
        <div className="opts-footer opts-footer--profiles">
            <div className="opts-footer__left">
                {currentProfile ? (
                    <span className="opts-footer__hint">
                        当前账户：<strong>{currentProfile.name}</strong>
                    </span>
                ) : null}
            </div>
            <div className="opts-footer__right">
                <Button onClick={requestClose} disabled={busy !== null} data-testid="profiles-close">
                    关闭
                </Button>
            </div>
        </div>
    );

    return (
        <Dialog
            open={open}
            title="账户"
            onClose={requestClose}
            width="min(423px, 94vw)"
            height="min(356px, 88vh)"
            className="opts-dialog opts-dialog--profiles"
            bodyClassName="opts-dialog__body opts-profiles__body"
            footer={footer}
            testId="profiles-dialog"
            closeOnEsc={busy === null}
        >
            {loading ? (
                <LoadingPane label="正在加载账户…" />
            ) : loadError ? (
                <div className="opts-panel__state">
                    <ErrorBanner
                        message={`无法加载账户：${loadError}`}
                        onRetry={() => setReloadTick((n) => n + 1)}
                    />
                </div>
            ) : (
                <div className="opts-profiles">
                    <div className="opts-profiles__main">
                        <div className="opts-profiles__list" role="listbox" aria-label="账户列表">
                            {profiles.length === 0 ? (
                                <div className="opts-profiles__empty">尚未创建任何账户。点击「添加」创建一个账户。</div>
                            ) : (
                                profiles.map((profile) => {
                                    const isSelected = profile.id === selectedId;
                                    const isCurrent = profile.id === currentId;
                                    return (
                                        <button
                                            key={profile.id}
                                            type="button"
                                            role="option"
                                            aria-selected={isSelected}
                                            className={cn("opts-profile", isSelected && "is-selected")}
                                            onClick={() => {
                                                setSelectedId(profile.id);
                                                setActionError(null);
                                                setStatusMessage(null);
                                                if (mode !== "list") setMode("list");
                                            }}
                                            onDoubleClick={() => void openProfileById(profile.id)}
                                            data-testid={`profile-row-${profile.id}`}
                                        >
                                            <span className="opts-profile__name">{profile.name}</span>
                                            {isCurrent ? <span className="opts-profile__badge">当前</span> : null}
                                        </button>
                                    );
                                })
                            )}
                        </div>
                        <div className="opts-profiles__actions">
                            <Button
                                variant="primary"
                                onClick={() => void openProfileById(selectedId)}
                                disabled={!selectedId || busy !== null}
                                data-testid="profiles-open"
                                data-autofocus
                            >
                                {busy === "open" ? "正在打开…" : "打开"}
                            </Button>
                            <Button onClick={startAdd} disabled={busy !== null} data-testid="profiles-add">
                                添加
                            </Button>
                            <Button onClick={startDelete} disabled={!selectedId || busy !== null} data-testid="profiles-delete">
                                删除
                            </Button>
                        </div>
                    </div>

                    {mode === "add" ? (
                        <form
                            className="opts-profile-prompt"
                            onSubmit={(e) => {
                                e.preventDefault();
                                void confirmAdd();
                            }}
                        >
                            <label className="opts-profile-prompt__label" htmlFor="opts-profile-name-input">
                                名称：
                            </label>
                            <Input
                                id="opts-profile-name-input"
                                ref={nameInputRef}
                                value={name}
                                placeholder="例如：账户 2"
                                invalid={Boolean(nameError)}
                                aria-label="账户名称"
                                data-testid="profile-add-name"
                                onChange={(e) => {
                                    setName(e.target.value);
                                    setNameError(null);
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === "Escape") {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        cancelPrompt();
                                    }
                                }}
                            />
                            {nameError ? (
                                <div className="opts-row__error" role="alert">
                                    {nameError}
                                </div>
                            ) : null}
                            <div className="opts-profile-prompt__actions">
                                <Button
                                    type="submit"
                                    size="sm"
                                    variant="primary"
                                    disabled={busy === "add"}
                                    data-testid="profile-add-confirm"
                                >
                                    {busy === "add" ? "正在创建…" : "确定"}
                                </Button>
                                <Button size="sm" onClick={cancelPrompt} disabled={busy === "add"} data-testid="profile-add-cancel">
                                    取消
                                </Button>
                            </div>
                        </form>
                    ) : null}

                    {mode === "delete" && selected ? (
                        <div className="opts-profile-prompt" role="alertdialog" aria-label="删除账户确认">
                            <div className="opts-profile-prompt__warning">
                                确定要将帐户「{selected.name}」下的所有卡片、笔记和媒体文件全都删除？此操作无法撤销。
                            </div>
                            <div className="opts-profile-prompt__actions">
                                <Button
                                    size="sm"
                                    variant="danger"
                                    onClick={() => void confirmDelete()}
                                    disabled={busy === "delete"}
                                    data-testid="profile-delete-confirm"
                                >
                                    {busy === "delete" ? "正在删除…" : "删除"}
                                </Button>
                                <Button size="sm" onClick={cancelPrompt} disabled={busy === "delete"} data-testid="profile-delete-cancel">
                                    取消
                                </Button>
                            </div>
                        </div>
                    ) : null}

                    {actionError ? (
                        <Notice tone="error" testId="profiles-error">
                            {actionError}
                        </Notice>
                    ) : null}
                    {statusMessage ? (
                        <Notice tone="success" testId="profiles-status">
                            {statusMessage}
                        </Notice>
                    ) : null}
                    <div className="opts-profiles__hint">
                        双击账户或点击「打开」即可切换账户；切换后界面会重新加载该账户的数据。
                    </div>
                </div>
            )}
        </Dialog>
    );
}

export default ProfilesDialog;
