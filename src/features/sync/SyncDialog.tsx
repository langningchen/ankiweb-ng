/**
 * SyncDialog — aligned with desktop Anki's sync UI (core/qt/aqt/sync.py +
 * core/ftl/core/sync.ftl):
 *
 *  - Not signed in: 250x203 "需要账号" login dialog (heading, sign-up link,
 *    "AnkiWeb 账号：" / "密码：" fields, 取消/确定). Relay/target server settings
 *    are moved out of the main flow into a secondary "服务器…" view.
 *  - Signed in: compact sync panel with account summary, last sync time,
 *    progress/status, server message, errors, full-sync conflict prompt (with
 *    the official conflict explanation wording) and 立即同步/取消/注销 actions.
 *  - Full-sync prompt: 上传/下载/取消, aligned with sync-conflict-explanation2.
 *
 * All user-visible Chinese literals are auto-wrapped for i18n by the Vite
 * plugin; English copy lives in src/i18n/dict/en-US/sync.json.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button, Dialog, Input, cn, useFieldId } from "@/ui";
import { LOCALES, getLanguage, setLanguage } from "@/i18n";
import { DEFAULT_RELAY_URL, DEFAULT_TARGET_URL } from "./endpoint.ts";
import { getLastEndpointSettings, getSyncAccount } from "./account.ts";
import { isMixedContentRisk, probeDirectTarget, type DirectProbeResult } from "./preflight.ts";
import {
  cancelSync,
  clearSyncError,
  login,
  logout,
  refreshSyncAccount,
  syncNow,
} from "./controller.ts";
import { useSyncRuntime } from "./hooks.ts";
import {
  formatSyncTime,
  isAnkiWebTarget,
  syncConflictTexts,
  syncDownloadLabel,
  syncUploadLabel,
} from "./format.ts";
import type {
  FullSyncChoice,
  FullSyncRequestInfo,
  SyncConnectionMode,
  SyncPhase,
  SyncResult,
  SyncRpcClient,
  SyncSyncedInfo,
} from "./types.ts";
import "./sync.css";

export interface SyncDialogProps {
  /** Whether the dialog is open. */
  open: boolean;
  /** Close the dialog (wired by the App DialogLayer / store). */
  onClose: () => void;
  /**
   * Called after a successful sync (status "synced" or "no-changes").
   * The host should refresh decks/overview/store. For full syncs the profile is
   * reopened before this callback runs (unless handleFullSyncReopen={false}),
   * so a plain refreshAll()/refreshDecks() is enough.
   */
  onSynced?: (info: SyncSyncedInfo) => void | Promise<void>;
  /**
   * Automatically reopen the profile (afterFullSync) after a full sync.
   * Default true; set false if the host wants to handle the reopen itself.
   */
  handleFullSyncReopen?: boolean;
  /** Override the active profile (defaults to anki.getState().profileId). */
  profileId?: string;
  /** Override the RPC client (tests / preview harness only). */
  client?: SyncRpcClient;
  /**
   * When true (default), a successful login immediately starts a sync inside
   * the dialog (manual dialog flow). When false, onLoginSuccess handles the
   * follow-up (used by the login overlay: close the dialog and let the global
   * status bar/overlay continue the sync).
   */
  autoSyncOnLogin?: boolean;
  /** Called after a successful login (before starting a sync or closing). */
  onLoginSuccess?: () => void | Promise<void>;
}

interface FullPromptState {
  info: FullSyncRequestInfo;
  resolve: (choice: FullSyncChoice) => void;
}

function CancelGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6"
        fill="none"
        stroke="#d0342c"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function OkGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M2.2 8.6l3.6 3.6L13.8 3.6"
        fill="none"
        stroke="#1f9d3f"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const ACTIVE_PHASES: SyncPhase[] = [
  "login",
  "checking",
  "collection",
  "full-choice",
  "full-upload",
  "full-download",
  "media",
];

function ErrorBox({ text, detail }: { text: string; detail?: string | null }) {
  return (
    <div className="sync-error" role="alert" data-testid="sync-error">
      <span className="sync-error__icon" aria-hidden="true">
        !
      </span>
      <div className="sync-error__body">
        <div className="sync-error__text">{text}</div>
        {detail ? <div className="sync-error__detail">{detail}</div> : null}
      </div>
    </div>
  );
}

/**
 * MediaSyncProgress.checked/added/removed are pre-formatted, already localized
 * strings produced by the core (e.g. "已检查：3" / "已新增：1↑ 0↓"). Join them
 * as-is instead of adding our own labels.
 */
function mediaCounts(progress: { checked: string; added: string; removed: string }): string {
  // The core wraps numbers in Unicode bidi isolates (U+2066..U+2069); strip them
  // so text content stays clean (same treatment as the shell's studied-today text).
  const strip = (value: string) => value.replace(/[\u2066\u2067\u2068\u2069]/g, "").trim();
  const parts = [progress.checked, progress.added, progress.removed]
    .filter((value): value is string => typeof value === "string" && value.trim() !== "")
    .map(strip);
  return parts.length > 0 ? parts.join("；") : "";
}

export function SyncDialog({
  open,
  onClose,
  onSynced,
  handleFullSyncReopen = true,
  profileId,
  client,
  autoSyncOnLogin = true,
  onLoginSuccess,
}: SyncDialogProps) {
  const runtime = useSyncRuntime();
  const storedAccount = getSyncAccount(profileId);
  const account =
    storedAccount ?? (profileId === undefined || runtime.profileId === profileId ? runtime.account : null);
  const initialAccount = storedAccount ?? account;
  // Without an account, prefill from the last-used settings (so a direct-mode
  // user does not silently fall back to relay after logout / auth expiry).
  const lastEndpoint = initialAccount ? null : getLastEndpointSettings();

  const [username, setUsername] = useState(initialAccount?.username ?? "");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<SyncConnectionMode>(
    initialAccount?.mode ?? lastEndpoint?.mode ?? "relay",
  );
  const [relayInput, setRelayInput] = useState(
    initialAccount?.relayUrl ?? lastEndpoint?.relayUrl ?? DEFAULT_RELAY_URL,
  );
  const [targetInput, setTargetInput] = useState(
    initialAccount?.targetUrl ?? lastEndpoint?.targetUrl ?? DEFAULT_TARGET_URL,
  );
  const [directTest, setDirectTest] = useState<DirectProbeResult | null>(null);
  const [directTesting, setDirectTesting] = useState(false);
  const [serverView, setServerView] = useState(false);
  const [pending, setPending] = useState<"login" | "sync" | null>(null);
  const [fullPrompt, setFullPrompt] = useState<FullPromptState | null>(null);
  // Language can be switched before signing in (persisted + reload so the
  // whole page and the core pick up the new locale).
  const [loginLanguage, setLoginLanguage] = useState(() => getLanguage());
  const promptRef = useRef<FullPromptState | null>(null);
  const onSyncedRef = useRef(onSynced);
  onSyncedRef.current = onSynced;
  const onLoginSuccessRef = useRef(onLoginSuccess);
  onLoginSuccessRef.current = onLoginSuccess;

  const usernameId = useFieldId("sync-username");
  const passwordId = useFieldId("sync-password");
  const relayId = useFieldId("sync-relay-url");
  const targetId = useFieldId("sync-target-url");
  const modeName = useFieldId("sync-mode");

  // Pick up the current profile's account whenever the dialog opens.
  useEffect(() => {
    if (!open) return;
    refreshSyncAccount(profileId);
  }, [open, profileId]);

  // Closing / unmounting while a full-sync prompt is pending resolves it as cancel.
  useEffect(() => {
    if (open) return;
    setServerView(false);
    const prompt = promptRef.current;
    if (prompt) {
      promptRef.current = null;
      setFullPrompt(null);
      prompt.resolve("cancel");
    }
  }, [open]);

  useEffect(() => {
    return () => {
      const prompt = promptRef.current;
      promptRef.current = null;
      prompt?.resolve("cancel");
    };
  }, []);

  const busy = pending !== null || runtime.syncing || runtime.mediaSyncing || runtime.busy;

  const notifySynced = useCallback(async (result: SyncResult): Promise<void> => {
    if (result.status !== "synced" && result.status !== "no-changes") return;
    const info: SyncSyncedInfo = {
      fullSync: result.fullSync === true,
      status: result.status,
      ...(result.media ? { mediaSynced: result.media.synced } : {}),
      ...(result.reopened ? { reopened: true } : {}),
    };
    try {
      await onSyncedRef.current?.(info);
    } catch {
      // A failing host callback must not break the dialog or hide sync success.
    }
  }, []);

  const requestFullSyncChoice = useCallback((info: FullSyncRequestInfo): Promise<FullSyncChoice> => {
    return new Promise<FullSyncChoice>((resolve) => {
      const entry: FullPromptState = {
        info,
        resolve: (choice: FullSyncChoice) => {
          if (promptRef.current === entry) promptRef.current = null;
          setFullPrompt((cur) => (cur === entry ? null : cur));
          resolve(choice);
        },
      };
      promptRef.current = entry;
      setFullPrompt(entry);
    });
  }, []);

  const beginSync = useCallback(async (): Promise<void> => {
    setPending("sync");
    try {
      const result = await syncNow({
        syncMedia: true,
        profileId,
        client,
        reopenAfterFullSync: handleFullSyncReopen,
        onFullSyncRequired: requestFullSyncChoice,
        // Manual dialog: keep executing FULL_DOWNLOAD/FULL_UPLOAD directly.
        onFullDownloadConfirm: () => true,
        onFullUploadConfirm: () => true,
        source: "manual",
      });
      await notifySynced(result);
    } finally {
      setPending(null);
    }
  }, [client, handleFullSyncReopen, notifySynced, profileId, requestFullSyncChoice]);

  const handleLogin = useCallback(async (): Promise<void> => {
    if (pending) return;
    setPending("login");
    try {
      const result = await login({
        username,
        password,
        mode,
        relayUrl: relayInput,
        targetUrl: targetInput,
        profileId,
        client,
      });
      if (!result.ok) return;
      setPassword("");
      if (onLoginSuccessRef.current) {
        await onLoginSuccessRef.current();
      }
      if (!autoSyncOnLogin) return;
      setPending("sync");
      const syncResult = await syncNow({
        syncMedia: true,
        profileId,
        client,
        reopenAfterFullSync: handleFullSyncReopen,
        onFullSyncRequired: requestFullSyncChoice,
        // Manual dialog: keep executing FULL_DOWNLOAD/FULL_UPLOAD directly.
        onFullDownloadConfirm: () => true,
        onFullUploadConfirm: () => true,
        source: "manual",
      });
      await notifySynced(syncResult);
    } finally {
      setPending(null);
    }
  }, [
    autoSyncOnLogin,
    client,
    handleFullSyncReopen,
    mode,
    notifySynced,
    password,
    pending,
    profileId,
    relayInput,
    requestFullSyncChoice,
    targetInput,
    username,
  ]);

  const handleLogout = useCallback((): void => {
    if (busy) return;
    if (account) {
      // Keep the last-used account/addresses in the form for a quick re-login.
      setUsername(account.username);
      setRelayInput(account.relayUrl);
      setTargetInput(account.targetUrl);
      setMode(account.mode ?? "relay");
    }
    setPassword("");
    setDirectTest(null);
    setServerView(false);
    logout(profileId);
  }, [account, busy, profileId]);

  const handleClose = useCallback((): void => {
    const prompt = promptRef.current;
    if (prompt) {
      promptRef.current = null;
      setFullPrompt(null);
      prompt.resolve("cancel");
    }
    onClose();
  }, [onClose]);

  const resolveFullPrompt = useCallback((choice: FullSyncChoice): void => {
    const prompt = promptRef.current;
    promptRef.current = null;
    setFullPrompt(null);
    prompt?.resolve(choice);
  }, []);

  const resetEndpoints = useCallback((): void => {
    setRelayInput(DEFAULT_RELAY_URL);
    setTargetInput(DEFAULT_TARGET_URL);
    setDirectTest(null);
  }, []);

  const testDirect = useCallback(async (): Promise<void> => {
    if (directTesting) return;
    setDirectTesting(true);
    setDirectTest(null);
    try {
      const result = await probeDirectTarget(targetInput, { timeoutMs: 5000 });
      setDirectTest(result);
    } finally {
      setDirectTesting(false);
    }
  }, [directTesting, targetInput]);

  const clearErrorOnEdit = useCallback((): void => {
    if (runtime.error) clearSyncError();
  }, [runtime.error]);

  const errorBox = runtime.error ? <ErrorBox text={runtime.error} detail={runtime.errorDetail} /> : null;
  const showServers = !account && serverView;

  const isActive = ACTIVE_PHASES.includes(runtime.phase);
  const mediaProgress = runtime.media;
  const progressText = runtime.detail ?? (mediaProgress ? mediaCounts(mediaProgress) : "");

  let statusText: string;
  if (isActive) {
    statusText = runtime.message || "正在同步…";
  } else if (runtime.phase === "error") {
    statusText = "同步失败。";
  } else if (runtime.phase === "cancelled") {
    statusText = "已取消同步。";
  } else if (runtime.phase === "done") {
    statusText = runtime.message || "同步完成。";
  } else {
    statusText = account?.lastSyncAt ? `上次同步：${formatSyncTime(account.lastSyncAt)}` : "尚未同步。";
  }

  const mediaWarning =
    runtime.phase !== "error" && runtime.lastResult?.media?.error ? runtime.lastResult.media.error : null;

  const handleLoginLanguageChange = (code: string) => {
    setLoginLanguage(code);
    if (setLanguage(code)) window.location.reload();
  };

  /* ---------------------------------------------------------------------- */
  /* 需要账号 (login) — 250x203, matches 25-sync-login.png                   */
  /* ---------------------------------------------------------------------- */
  const loginBody: ReactNode = (
    <div className="sync-login" data-testid="sync-login-view">
      <div className="sync-login__head">
        <h1 className="sync-h1">需要账号</h1>
        <button
          type="button"
          className="sync-sublink"
          data-testid="sync-servers-open"
          onClick={() => setServerView(true)}
          title="自定义转发服务器与同步服务器"
        >
          服务器…
        </button>
      </div>
      <p className="sync-login__intro">
        需要一个免费账号以同步您的集合，请先
        <a
          className="sync-link"
          href="https://ankiweb.net/account/signup"
          target="_blank"
          rel="noopener noreferrer"
        >
          注册账号
        </a>
        ，并在下方登录。
      </p>
      {errorBox}
      <form
        className="sync-login__form"
        onSubmit={(event) => {
          event.preventDefault();
          void handleLogin();
        }}
        noValidate
      >
        <div className="sync-login__grid">
          <label className="sync-label" htmlFor={usernameId}>
            AnkiWeb 账号：
          </label>
          <Input
            id={usernameId}
            data-testid="sync-username"
            data-autofocus
            value={username}
            onChange={(event) => {
              setUsername(event.target.value);
              clearErrorOnEdit();
            }}
            autoComplete="username"
            spellCheck={false}
            disabled={busy}
          />
          <label className="sync-label" htmlFor={passwordId}>
            密码：
          </label>
          <Input
            id={passwordId}
            data-testid="sync-password"
            type="password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              clearErrorOnEdit();
            }}
            autoComplete="current-password"
            disabled={busy}
          />
        </div>
      </form>
    </div>
  );

  /* ---------------------------------------------------------------------- */
  /* 服务器设置 (secondary view, keeps relay/target configurable)            */
  /* ---------------------------------------------------------------------- */
  const directMixedRisk = mode === "direct" && isMixedContentRisk(targetInput);
  const directAnkiWeb = mode === "direct" && isAnkiWebTarget(targetInput);

  const serversBody: ReactNode = (
    <div className="sync-servers" data-testid="sync-servers-view" data-mode={mode}>
      <h1 className="sync-h1">同步服务器</h1>
      {mode === "direct" ? (
        <p className="sync-servers__intro">
          同步请求会由浏览器直接发送到同步服务器，不经过转发服务器。此模式面向专业人员，属于实验性功能。
        </p>
      ) : (
        <p className="sync-servers__intro">
          同步请求会先发送到转发服务器，再由转发服务器转发到你配置的同步服务器。转发服务器只转发请求，不存储任何数据。
        </p>
      )}
      <div className="sync-mode" data-testid="sync-connection-mode" role="radiogroup" aria-label="连接方式">
        <span className="sync-mode__label">连接方式：</span>
        <label className="sync-mode__option">
          <input
            type="radio"
            name={modeName}
            value="relay"
            data-testid="sync-mode-relay"
            checked={mode === "relay"}
            disabled={busy}
            onChange={() => {
              setMode("relay");
              setDirectTest(null);
              clearErrorOnEdit();
            }}
          />
          <span>服务器转发（默认）</span>
        </label>
        <label className="sync-mode__option">
          <input
            type="radio"
            name={modeName}
            value="direct"
            data-testid="sync-mode-direct"
            checked={mode === "direct"}
            disabled={busy}
            onChange={() => {
              setMode("direct");
              setDirectTest(null);
              clearErrorOnEdit();
            }}
          />
          <span>客户端直连（高级）</span>
        </label>
      </div>
      <div className="sync-servers__grid">
        {mode === "relay" ? (
          <>
            <label className="sync-label" htmlFor={relayId}>
              转发服务器：
            </label>
            <div className="sync-servers__control">
              <Input
                id={relayId}
                data-testid="sync-relay-url"
                data-autofocus
                value={relayInput}
                onChange={(event) => {
                  setRelayInput(event.target.value);
                  clearErrorOnEdit();
                }}
                placeholder={DEFAULT_RELAY_URL}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                disabled={busy}
              />
              <div className="sync-hint">
                只转发请求，不存储数据。默认使用当前站点地址（本机开发时为本机 8081 端口）；只填协议、主机和端口，不要带路径。
              </div>
            </div>
          </>
        ) : null}
        <label className="sync-label" htmlFor={targetId}>
          同步服务器：
        </label>
        <div className="sync-servers__control">
          <Input
            id={targetId}
            data-testid="sync-target-url"
            {...(mode === "direct" ? { "data-autofocus": true } : {})}
            value={targetInput}
            onChange={(event) => {
              setTargetInput(event.target.value);
              setDirectTest(null);
              clearErrorOnEdit();
            }}
            placeholder={DEFAULT_TARGET_URL}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            disabled={busy}
          />
          <div className="sync-hint">
            实际保存数据的同步服务。默认 AnkiWeb，也可填写自建同步服务器地址（如 http://localhost:27701/）。
          </div>
        </div>
      </div>
      {mode === "direct" ? (
        <div className="sync-direct" data-testid="sync-direct-hint">
          <div className="sync-hint sync-hint--warning">
            客户端直连（高级，面向专业人员/实验性功能）：同步服务器需允许跨域访问（CORS，含 OPTIONS 预检），并在响应中暴露 anki-original-size 头（Access-Control-Expose-Headers）；或由浏览器扩展/本地 HTTP 页面等环境配合。默认建议使用服务器转发。
          </div>
          <div className="sync-hint sync-hint--warning">
            HTTPS 页面直连 HTTP 目标会被浏览器混合内容策略拦截；仅 HTTPS 目标、本地 HTTP 页面或允许不安全内容的浏览器设置下可用。
          </div>
          {directMixedRisk ? (
            <div className="sync-hint sync-hint--warning" data-testid="sync-direct-mixed-warning">
              当前页面为 HTTPS，而同步服务器是 HTTP：浏览器会拦截该直连请求。请改用 HTTPS 同步服务器，或在本地 HTTP 页面/允许不安全内容的环境中使用。
            </div>
          ) : null}
          {directAnkiWeb ? (
            <div className="sync-hint sync-hint--warning" data-testid="sync-direct-ankiweb-warning">
              当前为 AnkiWeb 官方服务器：官方不支持从浏览器直接连接（实验性功能）。如遇预检/CORS 失败，请保持使用服务器转发。
            </div>
          ) : null}
          <div className="sync-direct__test">
            <Button
              size="sm"
              data-testid="sync-direct-test"
              onClick={() => void testDirect()}
              disabled={busy || directTesting}
            >
              {directTesting ? "正在测试…" : "测试直连"}
            </Button>
            {directTest ? (
              <div
                className="sync-direct__result"
                data-testid="sync-direct-test-result"
                data-status={directTest.kind}
                role="status"
              >
                {directTest.message}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );

  /* ---------------------------------------------------------------------- */
  /* 已登录：同步面板                                                        */
  /* ---------------------------------------------------------------------- */
  const downloadLabel = syncDownloadLabel(account?.targetUrl);
  const uploadLabel = syncUploadLabel(account?.targetUrl);
  const conflict = syncConflictTexts(account?.targetUrl);

  const loggedInBody: ReactNode = (
    <div className="sync-signed-in" data-testid="sync-signed-in-view">
      <h1 className="sync-h1">同步</h1>
      <div className="sync-account" data-testid="sync-account-card">
        <div className="sync-account__row">
          <span className="sync-account__label">账户</span>
          <span className="sync-account__value" data-testid="sync-account" title={account?.username}>
            {account?.username}@{account?.targetUrl}
          </span>
        </div>
        <div className="sync-account__row">
          <span className="sync-account__label">转发服务器</span>
          <span className="sync-account__value sync-account__value--muted" data-testid="sync-relay-current">
            {account?.relayUrl}
          </span>
        </div>
        <div className="sync-account__row">
          <span className="sync-account__label">上次同步</span>
          <span className="sync-account__value" data-testid="sync-last-sync">
            {formatSyncTime(account?.lastSyncAt)}
          </span>
        </div>
      </div>

      {errorBox}

      {runtime.serverMessage ? (
        <div className="sync-server-message" data-testid="sync-server-message" role="note">
          <div className="sync-server-message__title">服务器消息</div>
          <div className="sync-server-message__body">{runtime.serverMessage}</div>
        </div>
      ) : null}

      <div className="sync-status-row">
        <div
          className={cn(
            "sync-status",
            isActive && "is-active",
            runtime.phase === "error" && "is-error",
            runtime.phase === "done" && "is-done",
            runtime.phase === "cancelled" && "is-cancelled",
          )}
          data-testid="sync-status"
          data-phase={runtime.phase}
          role="status"
          aria-live="polite"
        >
          {statusText}
        </div>
        {busy && !fullPrompt ? <span className="sync-spinner" aria-hidden="true" /> : null}
      </div>
      <div className="sync-progress" data-testid="sync-progress" data-phase={runtime.phase} aria-live="polite">
        {progressText}
      </div>

      {mediaWarning ? (
        <div className="sync-warning" role="status" data-testid="sync-media-warning">
          {mediaWarning}
        </div>
      ) : null}

      {fullPrompt ? (
        <div className="sync-prompt" data-testid="sync-full-prompt" role="group" aria-label="需要完整同步">
          <p className="sync-prompt__text">{conflict.intro}</p>
          <ul className="sync-prompt__list">
            <li>
              <strong>{downloadLabel}</strong>：{conflict.downloadItem}
            </li>
            <li>
              <strong>{uploadLabel}</strong>：{conflict.uploadItem}
            </li>
          </ul>
          <p className="sync-prompt__text">{conflict.footer}</p>
          <div className="sync-prompt__actions">
            <Button data-testid="sync-full-upload" onClick={() => resolveFullPrompt("upload")}>
              {uploadLabel}
            </Button>
            <Button data-testid="sync-full-download" onClick={() => resolveFullPrompt("download")}>
              {downloadLabel}
            </Button>
            <Button className="is-default" data-testid="sync-full-cancel" onClick={() => resolveFullPrompt("cancel")}>
              取消
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );

  /* ---------------------------------------------------------------------- */
  /* Footer                                                                  */
  /* ---------------------------------------------------------------------- */
  const footer = showServers ? (
    <>
      <Button
        variant="ghost"
        size="sm"
        data-testid="sync-reset-endpoints"
        onClick={resetEndpoints}
        disabled={busy}
      >
        恢复默认地址
      </Button>
      <div className="dialog-footer-buttons">
        <Button className="is-default" data-testid="sync-servers-back" onClick={() => setServerView(false)}>
          返回
        </Button>
      </div>
    </>
  ) : !account ? (
    <>
      <select
        className="sync-login__lang"
        data-testid="sync-login-language"
        aria-label="界面语言"
        title="界面语言"
        value={loginLanguage}
        onChange={(event) => handleLoginLanguageChange(event.target.value)}
      >
        {LOCALES.map((locale) => (
          <option key={locale.code} value={locale.code}>
            {locale.nativeName}
          </option>
        ))}
      </select>
      <Button icon={<CancelGlyph />} onClick={handleClose} data-testid="sync-dialog-close">
        取消
      </Button>
      <Button
        icon={<OkGlyph />}
        className="is-default"
        data-testid="sync-login"
        onClick={() => void handleLogin()}
        disabled={busy}
      >
        {pending === "login" ? "正在登录…" : "确定"}
      </Button>
    </>
  ) : (
    <>
      <Button data-testid="sync-logout" onClick={handleLogout} disabled={busy}>
        注销 / 切换账户
      </Button>
      <div className="dialog-footer-buttons">
        <Button data-testid="sync-dialog-close" onClick={handleClose}>
          关闭
        </Button>
        {busy && !fullPrompt ? (
          <Button data-testid="sync-cancel" onClick={() => void cancelSync()}>
            {runtime.phase === "media" ? "中止" : "取消"}
          </Button>
        ) : null}
        <Button
          variant="primary"
          data-testid="sync-now"
          onClick={() => void beginSync()}
          disabled={busy || fullPrompt !== null}
        >
          {busy && runtime.phase !== "login" ? "正在同步…" : "立即同步"}
        </Button>
      </div>
    </>
  );

  const dialogWidth = showServers ? 420 : !account ? 250 : 400;
  return (
    <Dialog
      open={open}
      title={!account ? "需要账号" : "同步"}
      onClose={handleClose}
      width={dialogWidth}
      testId="dialog-sync"
      ariaLabel={!account ? "需要账号" : "同步"}
      className={cn(
        "sync-panel",
        showServers ? "sync-panel--servers" : !account ? "sync-panel--login" : "sync-panel--signed-in",
      )}
      footer={footer}
    >
      {showServers ? serversBody : account ? loggedInBody : loginBody}
    </Dialog>
  );
}

export default SyncDialog;
