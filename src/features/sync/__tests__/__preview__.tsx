/**
 * Preview / smoke harness for SyncDialog with a mock sync RPC client.
 * Open /src/features/sync/__tests__/preview.html?scenario=normal (etc.) with vite dev.
 * Not part of the production bundle.
 */
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../../styles/tokens.css";
import "../../../styles/base.css";
import { SyncDialog } from "../SyncDialog";
import type { SyncRpcClient } from "../types";

const params = new URLSearchParams(location.search);
const scenario = params.get("scenario") ?? "normal";
const profileId = "preview";
const storageKey = "ankiweb-ng.sync." + profileId;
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

let abortPending: ((err: unknown) => void) | null = null;
let mediaPolls = 0;

function record(method: string, request: any): void {
  g.__mockCalls = [...(g.__mockCalls ?? []), { method, request }];
}

const client: SyncRpcClient = {
  async rpc<T = Record<string, unknown>>(service: string, method: string, request?: unknown): Promise<T> {
    const req = (request ?? {}) as any;
    record(method, req);
    if (method === "SyncCollection" && scenario === "cancel") {
      // Register the abort hook immediately so a cancel click at any time is honoured.
      return await new Promise<T>((_resolve, reject) => {
        abortPending = reject;
      });
    }
    await delay(method === "SyncCollection" || method === "FullUploadOrDownload" ? 120 : 30);
    switch (method) {
      case "SyncLogin": {
        if (scenario === "login-network" || String(req.endpoint ?? "").includes("9999")) {
          throw rpcError("NETWORK_ERROR", "connection refused");
        }
        if (scenario === "login-auth" || req.username !== "alice" || req.password !== "secret") {
          throw rpcError("SYNC_AUTH_ERROR", "Incorrect password");
        }
        return { hkey: "hk-preview", endpoint: req.endpoint } as T;
      }
      case "SyncCollection": {
        if (scenario === "network") throw rpcError("NETWORK_ERROR", "connection refused");
        if (scenario === "auth-expired") throw rpcError("SYNC_AUTH_ERROR", "AuthFailed");
        if (scenario === "full") {
          return { required: "FULL_SYNC", hostNumber: 3, serverMessage: "服务器提示：本地与服务器集合不一致，需要完整同步。" } as T;
        }
        if (scenario === "full-download") {
          return { required: "FULL_DOWNLOAD", hostNumber: 3, serverMessage: "本地集合为空，将从服务器下载。" } as T;
        }
        if (scenario === "no-changes") {
          return { required: "NO_CHANGES", hostNumber: 3 } as T;
        }
        return {
          required: "NORMAL_SYNC",
          hostNumber: 3,
          serverMessage: "来自服务器的消息：欢迎回来，alice！\n第二行消息。",
        } as T;
      }
      case "FullUploadOrDownload": {
        g.__lastFullUpload = req.upload;
        await delay(350);
        return {} as T;
      }
      case "SyncMedia": {
        if (scenario === "media-fail") throw rpcError("NETWORK_ERROR", "connection reset");
        return {} as T;
      }
      case "MediaSyncStatus": {
        mediaPolls += 1;
        if (mediaPolls === 1) {
          return { active: true, progress: { checked: "已检查：3", added: "已新增：1↑ 0↓", removed: "已删除：0↑ 0↓" } } as T;
        }
        return { active: false, progress: { checked: "已检查：5", added: "已新增：2↑ 0↓", removed: "已删除：1↑ 0↓" } } as T;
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
  getState: () => ({ profileId: "preview" }),
  async closeProfile() {
    g.__lifecycle = [...(g.__lifecycle ?? []), "close"];
  },
  async openProfile(id?: string) {
    g.__lifecycle = [...(g.__lifecycle ?? []), "open:" + String(id)];
    return { id };
  },
};

function Preview() {
  const [open, setOpen] = useState(true);
  const [synced, setSynced] = useState<unknown>(null);
  return (
    <div style={{ padding: 24, minHeight: "100vh" }}>
      <button type="button" data-testid="preview-reopen" onClick={() => setOpen(true)}>
        重新打开
      </button>
      {!open ? (
        <div data-testid="preview-closed" style={{ marginTop: 12 }}>
          对话框已关闭
        </div>
      ) : null}
      <pre data-testid="preview-synced" style={{ position: "absolute", left: -9999, top: 0 }}>
        {synced ? JSON.stringify(synced) : ""}
      </pre>
      <SyncDialog
        open={open}
        profileId={profileId}
        client={client}
        onClose={() => {
          g.__closed = true;
          setOpen(false);
        }}
        onSynced={(info) => {
          g.__synced = info;
          setSynced(info);
        }}
      />
      {g.__debugStorageKey ? null : null}
      <span data-testid="preview-storage-key" style={{ display: "none" }}>
        {storageKey}
      </span>
    </div>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(<Preview />);
