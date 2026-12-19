/**
 * Preview / smoke harness for the global sync flow: syncAction() + SyncOverlay
 * + login overlay + full-sync confirmations + server-message / media-log
 * dialogs, with a mock sync RPC client.
 *
 * Open /src/features/sync/__tests__/__preview__-overlay.html?scenario=normal
 * (scenarios: normal, media, full-sync, full-download, full-upload, cancel,
 * auth-error, network-error, login-error) with vite dev.
 * Not part of the production bundle.
 */
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../../styles/tokens.css";
import "../../../styles/base.css";
import { SyncOverlay } from "../SyncOverlay";
import {
  autoSyncOnOpen,
  cancelSync,
  openMediaLog,
  subscribeSyncEvents,
  syncAction,
  useSyncOverlayState,
  useSyncRuntime,
} from "../index";
import type { SyncRpcClient } from "../types";

const params = new URLSearchParams(location.search);
const scenario = params.get("scenario") ?? "normal";
const profileId = "preview";
const g = globalThis as any;

type RpcError = Error & { kind?: string };
function rpcError(kind: string, message: string): RpcError {
  const err = new Error(message) as RpcError;
  err.kind = kind;
  return err;
}
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function record(method: string, request: any): void {
  g.__mockCalls = [...(g.__mockCalls ?? []), { method, request }];
}

let abortPending: ((err: unknown) => void) | null = null;
let mediaPolls = 0;

const client: SyncRpcClient = {
  async rpc<T = Record<string, unknown>>(service: string, method: string, request?: unknown): Promise<T> {
    const req = (request ?? {}) as any;
    record(method, req);
    if (method === "SyncCollection" && scenario === "cancel") {
      return await new Promise<T>((_resolve, reject) => {
        abortPending = reject;
      });
    }
    await delay(method === "SyncCollection" || method === "FullUploadOrDownload" ? 120 : 30);
    switch (method) {
      case "SyncLogin": {
        if (scenario === "login-error" || req.username !== "alice" || req.password !== "secret") {
          throw rpcError("SYNC_AUTH_ERROR", "Incorrect password");
        }
        return { hkey: "hk-overlay", endpoint: req.endpoint } as T;
      }
      case "SyncCollection": {
        if (scenario === "auth-error") throw rpcError("SYNC_AUTH_ERROR", "AuthFailed");
        if (scenario === "network-error") throw rpcError("NETWORK_ERROR", "connection refused");
        if (scenario === "full-sync") {
          return {
            required: "FULL_SYNC",
            hostNumber: 7,
            serverMessage:
              '<b>服务器提示：</b>本地与服务器不一致。<script>window.__xss = 1</script><a href="javascript:alert(1)">坏链接</a><a href="https://example.com/ok">好链接</a><br>请选择：',
          } as T;
        }
        if (scenario === "full-download") return { required: "FULL_DOWNLOAD", hostNumber: 7 } as T;
        if (scenario === "full-upload") return { required: "FULL_UPLOAD", hostNumber: 7 } as T;
        return {
          required: "NORMAL_SYNC",
          hostNumber: 7,
          ...(scenario === "normal"
            ? { serverMessage: "<b>欢迎回来</b>，服务器消息。<p>第二段 <i>斜体</i></p>" }
            : {}),
        } as T;
      }
      case "FullUploadOrDownload":
        return {} as T;
      case "SyncMedia": {
        await delay(scenario === "media" ? 600 : 0);
        return {} as T;
      }
      case "MediaSyncStatus": {
        mediaPolls += 1;
        return {
          active: false,
          progress: { checked: "已检查：3", added: "已新增：1↑ 0↓", removed: "已删除：0↑ 1↓" },
        } as T;
      }
      case "AbortSync": {
        if (abortPending) {
          const reject = abortPending;
          abortPending = null;
          reject(rpcError("INTERRUPTED", "interrupted"));
        }
        return {} as T;
      }
      case "AbortMediaSync":
        return {} as T;
      default:
        throw new Error("Unhandled mock method " + method + " on " + service);
    }
  },
  getState: () => ({ profileId }),
  async closeProfile() {
    g.__lifecycle = [...(g.__lifecycle ?? []), "close"];
  },
  async openProfile(id?: string) {
    g.__lifecycle = [...(g.__lifecycle ?? []), "open:" + String(id)];
    return { id };
  },
};

function Preview() {
  const overlay = useSyncOverlayState();
  const runtime = useSyncRuntime();
  const [events, setEvents] = useState<string[]>([]);

  useEffect(() => {
    return subscribeSyncEvents((event) => {
      const next =
        event.type === "started"
          ? event.type + ":" + event.source
          : event.type + ":" + event.source + ":" + event.result.status;
      g.__events = [...(g.__events ?? []), event];
      setEvents((cur) => [...cur, next]);
    });
  }, []);

  const stateSnapshot = {
    overlay: overlay.kind,
    phase: runtime.phase,
    syncing: runtime.syncing,
    busy: runtime.busy,
    message: runtime.message,
    detail: runtime.detail,
    progress: runtime.progress,
    fullSyncPrompt: runtime.fullSyncPrompt,
    fullSyncChoice: runtime.fullSyncChoice,
    mediaLog: runtime.mediaLog,
    serverMessage: runtime.serverMessage,
    error: runtime.error,
    errorKind: runtime.errorKind,
    account: runtime.account ? { username: runtime.account.username, targetUrl: runtime.account.targetUrl } : null,
  };

  return (
    <div style={{ padding: 24, minHeight: "100vh" }}>
      <button
        type="button"
        data-testid="preview-sync-action"
        onClick={() => {
          g.__events = [];
          setEvents([]);
          void syncAction({ client, profileId, source: "toolbar" });
        }}
      >
        同步（syncAction）
      </button>{" "}
      <button
        type="button"
        data-testid="preview-auto-open"
        onClick={() => {
          g.__events = [];
          setEvents([]);
          void autoSyncOnOpen({ client, profileId, force: true });
        }}
      >
        autoSyncOnOpen
      </button>{" "}
      <button type="button" data-testid="preview-media-log" onClick={() => openMediaLog()}>
        媒体日志
      </button>{" "}
      <button type="button" data-testid="preview-abort" onClick={() => void cancelSync()}>
        中止
      </button>
      <pre
        data-testid="preview-state"
        style={{ marginTop: 12, fontSize: 11, whiteSpace: "pre-wrap", maxWidth: 700 }}
      >
        {JSON.stringify(stateSnapshot)}
      </pre>
      <pre data-testid="preview-events" style={{ fontSize: 11 }}>
        {events.join(" | ")}
      </pre>
      <SyncOverlay client={client} />
    </div>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(<Preview />);
