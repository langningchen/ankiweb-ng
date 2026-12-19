/**
 * Maps backend/network errors from the core (AnkiRpcError with a `kind` field
 * matching BackendError.Kind, or plain Error messages) to friendly Chinese
 * messages for the sync dialog.
 */
import { relayFailureFromUnknown } from "./preflight.ts";
import type { SyncConnectionMode } from "./types.ts";
export interface SyncErrorInfo {
  /** Backend error kind (e.g. SYNC_AUTH_ERROR) or inferred label. */
  kind: string;
  /** Raw message from the core / JS runtime. */
  raw: string;
  /** Friendly Chinese message suitable for direct display. */
  title: string;
  /** Raw details shown underneath when they add information. */
  detail: string | null;
  auth: boolean;
  network: boolean;
  /** Relay/Cloudflare could not reach the target sync server (never an auth error). */
  relay: boolean;
  interrupted: boolean;
  unsupported: boolean;
  serverMessage: boolean;
}

export type SyncErrorContext = "login" | "sync" | "media";

export interface SyncErrorClassifyOptions {
  /** Connection mode of the attempt; defaults to "relay". */
  mode?: SyncConnectionMode;
}

const AUTH_HINTS = [
  "authfailed",
  "auth failed",
  "authentication failed",
  "wrong password",
  "incorrect password",
  "invalid password",
  "unauthorized",
  "not authenticated",
  "invalid hkey",
  "hostkey",
  "sync_auth_error",
];

const NETWORK_HINTS = [
  "networkerror",
  "network error",
  "connection refused",
  "connection reset",
  "connection timed out",
  "failed to connect",
  "could not connect",
  "connect error",
  "timed out",
  "timeout",
  "econnrefused",
  "econnreset",
  "enotfound",
  "ehostunreach",
  "dns",
  "unreachable",
  "offline",
  "failed to fetch",
  "network request failed",
  "xmlhttprequest",
  "xhr error",
  "cross-origin",
  "cors",
  "proxy error",
];

const UNSUPPORTED_HINTS = [
  "unknown rpc service",
  "unknown rpc method",
  "not implemented",
  "unsupported",
  "service not found",
  "sync is not available",
];

const INTERRUPTED_HINTS = ["interrupted", "aborted", "cancelled", "canceled"];

/** Server-side errors (core maps HTTP 5xx to SyncErrorKind::ServerError -> sync-server-error). */
const SERVER_ERROR_HINTS = ["服务出现错误", "encountered a problem", "server error", "servererror"];

/** Extra guidance for network/CORS/mixed-content failures in client-direct mode. */
/**
 * Direct mode: a missing CORS-exposed `anki-original-size` header (or an
 * unreadable/undecodable response) makes the core report sanity-check / DB-check
 * errors even though the request reached the server. Surface a direct hint
 * instead of the generic login failure.
 */
const DIRECT_PROTOCOL_HINTS = ["检查数据库", "check database", "sanity", "original size", "decode zstd"];

const DIRECT_PROTOCOL_HINT =
  "当前为客户端直连模式：请确认目标已配置 CORS，且 POST 响应暴露了 anki-original-size 头（Access-Control-Expose-Headers: anki-original-size, location, content-type）；若目标返回 400/Bad Request，请按下方原始信息检查同步服务器。";

const DIRECT_NETWORK_HINT =
  "当前为客户端直连模式：请确认同步服务器为 HTTPS（HTTPS 页面直连 HTTP 目标会被混合内容拦截），目标已允许跨域预检（OPTIONS /sync/*、/msync/* → 204 + Access-Control-Allow-*，且 POST 响应带 Access-Control-Allow-Origin 与 Access-Control-Expose-Headers: anki-original-size, location, content-type），或浏览器扩展/本地 HTTP 页面/允许不安全内容的环境已生效。";

/** Markers of a relay/Cloudflare reachability failure (never an auth error). */
const RELAY_HINTS = [
  "x-anki-relay-error",
  "raw-ip-unsupported",
  "cloudflare-edge-error",
  "upstream-unreachable",
  "upstream connection failed",
  "upstream timeout",
  "relay_unreachable",
  "error code: 1003",
  "error code: 1010",
];

export function errorKindOf(err: unknown): string {
  if (err && typeof err === "object") {
    const kind = (err as { kind?: unknown }).kind;
    if (typeof kind === "string" && kind.trim()) return kind.trim().toUpperCase();
  }
  return "";
}

export function errorMessageOf(err: unknown): string {
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const message = (err as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return String(err);
}

function includesAny(haystack: string, hints: string[]): boolean {
  return hints.some((hint) => haystack.includes(hint));
}

export function classifySyncError(
  err: unknown,
  context: SyncErrorContext = "sync",
  options: SyncErrorClassifyOptions = {},
): SyncErrorInfo {
  const mode: SyncConnectionMode = options.mode === "direct" ? "direct" : "relay";
  const kind = errorKindOf(err);
  const raw = errorMessageOf(err).trim();
  const lower = raw.toLowerCase();

  // The core already returns the official localized wrong-password message
  // (zh-CN: "用户名或密码错误，请重试。"); prefer it when present so the copy
  // matches desktop Anki, and fall back to our own hint otherwise.
  const authTitle = () => {
    // Only reuse the core's message as-is when it is already localized Chinese
    // (zh-CN UI); otherwise use our own friendly copy and keep the raw text as
    // the detail line.
    if (raw && raw.length <= 80 && /[\u4e00-\u9fff]/.test(raw) && /密码|账号|帐号/.test(raw)) {
      return raw;
    }
    return context === "login"
      ? "用户名或密码错误，或该账户不存在。请检查后重试。"
      : "登录已过期或账户验证失败，请重新登录。";
  };
  const networkTitle = () => "无法连接同步服务器，请检查转发服务器地址与网络连接。";
  const interruptedTitle = () => "同步已取消。";
  const genericTitle = () =>
    context === "login"
      ? "登录失败，请检查服务器地址或稍后重试。"
      : context === "media"
        ? "媒体同步失败，集合数据已同步。"
        : "同步失败，请稍后重试。";

  const make = (patch: Partial<SyncErrorInfo> & { title: string }): SyncErrorInfo => ({
    kind: kind || "UNKNOWN",
    raw,
    detail: raw && raw !== patch.title ? raw : null,
    auth: false,
    network: false,
    relay: false,
    interrupted: false,
    unsupported: false,
    serverMessage: false,
    ...patch,
  });

  const networkFailure = (): SyncErrorInfo => {
    if (mode === "direct") {
      const hint = DIRECT_NETWORK_HINT;
      return make({
        title: "无法连接到同步服务器",
        detail: raw && raw !== hint ? hint + "\n" + raw : hint,
        network: true,
      });
    }
    return make({ title: networkTitle(), network: true });
  };

  // Direct mode: core maps HTTP 5xx to SyncErrorKind::ServerError (official
  // "服务出现错误" message). Surface it as a server error, not a credential error.
  const directServerFailure = (): SyncErrorInfo | null => {
    if (mode !== "direct") return null;
    if (!SERVER_ERROR_HINTS.some((hint) => lower.includes(hint))) return null;
    const title =
      raw && raw.length <= 160 ? raw : context === "login" ? "登录失败：同步服务器出现错误，请稍后重试。" : "同步失败：同步服务器出现错误，请稍后重试。";
    return make({ title, detail: null });
  };

  const directProtocolFailure = (): SyncErrorInfo | null => {
    if (mode !== "direct") return null;
    if (!DIRECT_PROTOCOL_HINTS.some((hint) => lower.includes(hint))) return null;
    const hint = DIRECT_PROTOCOL_HINT;
    return make({
      title: "同步服务器响应异常（客户端直连）",
      detail: raw && raw !== hint ? hint + "\n" + raw : hint,
    });
  };

  // 0) Relay reachability failures (preflight RelayUnreachableError, or raw
  //    messages carrying relay/Cloudflare markers). Credentials may be correct
  //    while the relay/Cloudflare edge cannot reach the target sync server, so
  //    these must never be classified as auth errors.
  const relayFailure = relayFailureFromUnknown(err);
  if (
    kind === "RELAY_UNREACHABLE" ||
    relayFailure ||
    (mode !== "direct" && includesAny(lower, RELAY_HINTS))
  ) {
    const title = relayFailure?.title || "转发服务器无法访问同步服务器";
    const detail = relayFailure?.detail ?? (raw && raw !== title ? raw : null);
    return make({ kind: "RELAY_UNREACHABLE", title, detail, relay: true, network: true });
  }

  // 1) Explicit backend error kinds (BackendError.Kind from core).
  if (kind === "SYNC_AUTH_ERROR" || kind === "AUTH_ERROR") {
    return make({ title: authTitle(), auth: true });
  }
  if (kind === "NETWORK_ERROR") {
    return networkFailure();
  }
  if (kind === "INTERRUPTED") {
    return make({ title: interruptedTitle(), interrupted: true });
  }
  if (kind === "SYNC_SERVER_MESSAGE") {
    return make({
      title: raw || "同步服务器返回了错误信息。",
      serverMessage: true,
      detail: null,
    });
  }
  if (kind === "SYNC_OTHER_ERROR") {
    if (includesAny(lower, AUTH_HINTS) || lower.includes("forbidden")) {
      return make({ title: authTitle(), auth: true });
    }
    if (includesAny(lower, NETWORK_HINTS)) {
      return networkFailure();
    }
    const serverFailure = directServerFailure();
    if (serverFailure) return serverFailure;
    const protocolFailure = directProtocolFailure();
    if (protocolFailure) return protocolFailure;
    return make({ title: genericTitle() });
  }
  if (kind === "INVALID_INPUT") {
    return make({ title: genericTitle() });
  }

  // 2) No (or unknown) kind: fall back to message heuristics. This covers
  //    plain JS errors from the worker, fetch/XHR failures and mocks.
  if (includesAny(lower, UNSUPPORTED_HINTS) && !lower.includes("auth")) {
    return make({ title: "当前核心不支持同步功能（SyncService 不可用）。", unsupported: true });
  }
  if (includesAny(lower, INTERRUPTED_HINTS) && !lower.includes("timeout")) {
    return make({ title: interruptedTitle(), interrupted: true });
  }
  if (includesAny(lower, AUTH_HINTS)) {
    return make({ title: authTitle(), auth: true });
  }
  if (includesAny(lower, NETWORK_HINTS)) {
    return networkFailure();
  }
  const serverFailure = directServerFailure();
  if (serverFailure) return serverFailure;
  const protocolFailure = directProtocolFailure();
  if (protocolFailure) return protocolFailure;
  return make({ title: genericTitle() });
}
