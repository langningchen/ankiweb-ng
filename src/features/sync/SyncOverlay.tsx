/**
 * SyncOverlay — global sync dialogs, mounted once at the App root.
 *
 * Renders the transient sync dialogs without requiring SyncDialog to be
 * mounted:
 *   - login           250x203 "需要账号" dialog (reuses SyncDialog's login view)
 *   - full-choice     FULL_SYNC conflict explanation (official wording)
 *   - full-confirm    FULL_DOWNLOAD / FULL_UPLOAD confirmation (是 / 否)
 *   - server-message  server_message rich-text dialog
 *   - media-log       media sync log dialog (openMediaLog())
 *
 * All dialogs use the shared Dialog primitive (no OS title bar / drag) and
 * align their copy with core/qt/aqt/sync.py + core/ftl/core/sync.ftl.
 */
import { Button, Dialog } from "@/ui";
import { SyncDialog } from "./SyncDialog";
import {
  cancelSync,
  dismissSyncOverlay,
  handleLoginOverlaySuccess,
  resolveFullSyncChoice,
  resolveFullSyncConfirm,
} from "./controller";
import { useSyncOverlayState, useSyncRuntime } from "./hooks";
import {
  syncConflictTexts,
  syncConfirmDownloadText,
  syncConfirmUploadText,
  syncDownloadLabel,
  syncUploadLabel,
} from "./format";
import { RichTextView } from "./rich-text";
import type { SyncRpcClient } from "./types";
import "./sync.css";

export interface SyncOverlayProps {
  /** Override the RPC client (tests / preview harness only). */
  client?: SyncRpcClient;
}

function ServerMessageBox({ message }: { message: string }) {
  return (
    <div className="sync-server-message" data-testid="sync-server-message" role="note">
      <div className="sync-server-message__title">服务器消息</div>
      <RichTextView text={message} className="sync-server-message__body" />
    </div>
  );
}

export function SyncOverlay({ client }: SyncOverlayProps) {
  const overlay = useSyncOverlayState();
  const runtime = useSyncRuntime();

  if (overlay.kind === "none") return null;

  if (overlay.kind === "login") {
    return (
      <SyncDialog
        open
        autoSyncOnLogin={false}
        onClose={dismissSyncOverlay}
        onLoginSuccess={handleLoginOverlaySuccess}
        profileId={runtime.profileId ?? undefined}
        {...(client ? { client } : {})}
      />
    );
  }

  if (overlay.kind === "full-choice") {
    const targetUrl = overlay.targetUrl;
    const conflict = syncConflictTexts(targetUrl);
    const downloadLabel = syncDownloadLabel(targetUrl);
    const uploadLabel = syncUploadLabel(targetUrl);
    const serverMessage = overlay.serverMessage ?? runtime.serverMessage ?? null;
    return (
      <Dialog
        open
        title="同步"
        ariaLabel="同步"
        onClose={dismissSyncOverlay}
        width={440}
        testId="dialog-sync-full"
        className="sync-panel sync-panel--overlay"
        footer={
          <>
            <Button data-testid="sync-full-upload" onClick={() => resolveFullSyncChoice("upload")}>
              {uploadLabel}
            </Button>
            <Button data-testid="sync-full-download" onClick={() => resolveFullSyncChoice("download")}>
              {downloadLabel}
            </Button>
            <Button
              className="is-default"
              data-testid="sync-full-cancel"
              data-autofocus
              onClick={() => resolveFullSyncChoice("cancel")}
            >
              取消
            </Button>
          </>
        }
      >
        <div
          className="sync-overlay"
          data-testid="sync-full-prompt"
          role="group"
          aria-label="需要完整同步"
        >
          <h1 className="sync-h1">同步</h1>
          {serverMessage ? <ServerMessageBox message={serverMessage} /> : null}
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
        </div>
      </Dialog>
    );
  }

  if (overlay.kind === "full-confirm") {
    const targetUrl = overlay.targetUrl;
    const isUpload = overlay.mode === "upload";
    const question = isUpload ? syncConfirmUploadText(targetUrl) : syncConfirmDownloadText(targetUrl);
    const serverMessage = overlay.serverMessage ?? runtime.serverMessage ?? null;
    return (
      <Dialog
        open
        title="同步"
        ariaLabel="同步"
        onClose={dismissSyncOverlay}
        width={380}
        testId="dialog-sync-confirm"
        className="sync-panel sync-panel--overlay"
        footer={
          <>
            <Button
              className="is-default"
              data-testid="sync-full-confirm-yes"
              data-autofocus
              onClick={() => resolveFullSyncConfirm(true)}
            >
              是
            </Button>
            <Button data-testid="sync-full-confirm-no" onClick={() => resolveFullSyncConfirm(false)}>
              否
            </Button>
          </>
        }
      >
        <div
          className="sync-overlay"
          data-testid="sync-full-confirm"
          data-mode={overlay.mode}
          role="group"
          aria-label="需要完整同步"
        >
          <h1 className="sync-h1">同步</h1>
          {serverMessage ? <ServerMessageBox message={serverMessage} /> : null}
          <p className="sync-prompt__text">{question}</p>
        </div>
      </Dialog>
    );
  }

  if (overlay.kind === "server-message") {
    return (
      <Dialog
        open
        title="同步"
        ariaLabel="同步"
        onClose={dismissSyncOverlay}
        width={420}
        testId="dialog-sync-message"
        className="sync-panel sync-panel--overlay"
        footer={
          <>
            <Button
              className="is-default"
              data-testid="sync-server-message-close"
              data-autofocus
              onClick={dismissSyncOverlay}
            >
              关闭
            </Button>
          </>
        }
      >
        <div className="sync-overlay" data-testid="sync-server-message-dialog">
          <h1 className="sync-h1">服务器消息</h1>
          <RichTextView text={overlay.message} className="sync-server-message__body" />
        </div>
      </Dialog>
    );
  }

  // media-log
  const entries = runtime.mediaLog;
  const canAbort = runtime.mediaSyncing || (runtime.syncing && runtime.phase === "media");
  return (
    <Dialog
      open
      title="媒体日志"
      ariaLabel="媒体日志"
      onClose={dismissSyncOverlay}
      width={420}
      testId="dialog-sync-media-log"
      className="sync-panel sync-panel--overlay sync-panel--media-log"
      footer={
        <>
          {canAbort ? (
            <Button data-testid="sync-media-log-abort" onClick={() => void cancelSync()}>
              中止
            </Button>
          ) : null}
          <Button
            className="is-default"
            data-testid="sync-media-log-close"
            data-autofocus
            onClick={dismissSyncOverlay}
          >
            关闭
          </Button>
        </>
      }
    >
      <div className="sync-overlay" data-testid="sync-media-log-dialog">
        <h1 className="sync-h1">媒体日志</h1>
        <div
          className="sync-media-log"
          data-testid="sync-media-log"
          role="log"
          aria-live="polite"
          aria-label="媒体同步日志"
        >
          {entries.length === 0 ? (
            <div className="sync-media-log__empty">暂无媒体同步记录。</div>
          ) : (
            entries.map((entry, index) => (
              <div className="sync-media-log__line" key={index}>
                {entry.time}: {entry.text}
              </div>
            ))
          )}
        </div>
      </div>
    </Dialog>
  );
}

export default SyncOverlay;
