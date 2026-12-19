/**
 * Relay reachability preflight.
 *
 * Background: the core's SyncLogin maps HTTP 403 from the endpoint to
 * SyncErrorKind::Auth, so a relay/Cloudflare failure (e.g. Cloudflare Workers
 * cannot fetch a bare IP / non-standard port: "error code: 1003/1010", or a
 * 502/504 from the relay) used to surface as "用户名或密码错误，请重试。" even
 * though the credentials are correct.
 *
 * Before calling SyncLogin (and before a logged-in sync) we probe
 * `<relay>/t/<base64url(target)>/health` with a short timeout:
 *   - Relay/edge error (x-anki-relay-error header; 4xx/5xx JSON with
 *     {error, code, detail, hint}; 403 legacy "error code: N"; Cloudflare
 *     520-527) -> { ok: false, failure } with a friendly "转发服务器无法访问
 *     同步服务器" message; callers must NOT treat it as an auth error and must
 *     not clear the saved hkey.
 *   - 2xx/3xx/404/405 and other ordinary responses -> { ok: true } (proceed;
 *     real AnkiWeb/self-hosted servers may not implement /health).
 *   - Network/CORS failure of the probe itself -> { ok: true } so the normal
 *     SyncLogin path handles genuine network errors (avoids false failures on
 *     servers that do not expose CORS headers for /health).
 *   - Probe timeout -> { ok: false } with a "连接到同步服务器超时" message.
 */
import { buildRelayEndpoint, normalizeTargetBase, tryNormalizeTargetBase } from "./endpoint.ts";
import { isAnkiWebTarget } from "./format.ts";
import type { RelayFailureLike } from "./types.ts";

export interface RelayFailureInfo {
  /** Machine code (raw-ip-unsupported / cloudflare-edge-error / upstream-unreachable / ...) or synthetic code. */
  code: string;
  /** HTTP status observed on the probe (0 when not applicable). */
  status: number;
  /** Friendly Chinese title shown in the error box. */
  title: string;
  /** Friendly Chinese detail (description + hint) shown under the title. */
  detail: string;
}

export interface RelayPreflightFailure extends RelayFailureInfo {
  origin:
    | "relay-json"
    | "relay-header"
    | "legacy-cloudflare"
    | "cloudflare-edge"
    | "relay-config"
    | "probe-timeout";
  /** Raw error/detail/hint fields from the relay (when any). */
  error?: string;
  hint?: string;
}

export type RelayPreflightResult = { ok: true } | { ok: false; failure: RelayPreflightFailure };

export interface RelayPreflightOptions {
  /** Inject a fetch implementation (tests). Defaults to globalThis.fetch. */
  fetchImpl?: typeof fetch;
  /** Probe timeout in ms (default 6000). */
  timeoutMs?: number;
}

export const RELAY_PREFLIGHT_TIMEOUT_MS = 6000;

/** Error thrown by login/syncNow when the preflight detects a relay failure. */
export class RelayUnreachableError extends Error {
  readonly kind = "RELAY_UNREACHABLE";
  readonly relayFailure: RelayPreflightFailure;
  constructor(failure: RelayPreflightFailure) {
    super(failure.title);
    this.name = "RelayUnreachableError";
    this.relayFailure = failure;
  }
}

const DEFAULT_RELAY_HINT =
  "请使用 HTTPS 域名或 Cloudflare Tunnel 暴露同步服务器，或在客户端「服务器…」中把转发服务器改为能访问该同步服务器的自建 relay。";

/** Extra hint for relay unreachability: the advanced client-direct alternative. */
export const DIRECT_ALTERNATIVE_HINT =
  "高级：可在「服务器…」中改用客户端直连（需目标支持 CORS，或使用能模拟预检的浏览器扩展，或在本地 HTTP 页面/允许不安全内容的环境中使用）。";

function str(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  return undefined;
}

function tryParseJson(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    return null;
  } catch {
    return null;
  }
}

function includesCfErrorCode(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const m = /error code:\s*(\d+)/i.exec(text);
  return m ? m[1] : undefined;
}

function relayHintSuffix(hint: string | undefined): string {
  return hint ? " " + `转发服务器提示：${hint}` : "";
}

function describeFailure(input: {
  status: number;
  origin: RelayPreflightFailure["origin"];
  rawCode?: string;
  error?: string;
  detail?: string;
  hint?: string;
  legacyText?: string;
}): RelayPreflightFailure {
  const status = input.status;
  const rawLower = [input.rawCode, input.error, input.detail, input.legacyText]
    .filter((v): v is string => typeof v === "string")
    .join(" ")
    .toLowerCase();
  const cfCode =
    includesCfErrorCode(input.detail) ?? includesCfErrorCode(input.error) ?? includesCfErrorCode(input.legacyText);
  const hintSuffix = relayHintSuffix(input.hint);
  const base = {
    status,
    origin: input.origin,
    ...(input.error ? { error: input.error } : {}),
    ...(input.hint ? { hint: input.hint } : {}),
  };
  const reason = input.detail ?? input.error ?? input.rawCode ?? undefined;

  // Cloudflare Workers cannot fetch bare IPs / non-standard ports (1003/1010).
  if (
    input.origin === "legacy-cloudflare" ||
    (cfCode !== undefined && (cfCode === "1003" || cfCode === "1010" || cfCode.startsWith("10"))) ||
    rawLower.includes("raw-ip") ||
    rawLower.includes("raw ip") ||
    rawLower.includes("1003") ||
    rawLower.includes("1010")
  ) {
    const code = cfCode ?? input.rawCode ?? "raw-ip-unsupported";
    return {
      ...base,
      code: "raw-ip-unsupported",
      title: "转发服务器无法访问同步服务器",
      detail:
        `当前转发服务器（Cloudflare Workers）无法直接访问裸 IP 地址或非标准端口（${code}）。` +
        DEFAULT_RELAY_HINT +
        DIRECT_ALTERNATIVE_HINT +
        hintSuffix,
    };
  }

  if (rawLower.includes("cloudflare-edge") || input.origin === "cloudflare-edge" || (status >= 520 && status <= 527)) {
    return {
      ...base,
      code: "cloudflare-edge-error",
      title: "转发服务器无法访问同步服务器",
      detail:
        `Cloudflare 边缘节点返回错误（HTTP ${status || 520}）。请稍后重试；若持续出现，请检查同步服务器域名与 HTTPS 配置，或在客户端「服务器…」中把转发服务器改为能访问同步服务器的自建 relay。` +
        DIRECT_ALTERNATIVE_HINT +
        hintSuffix,
    };
  }

  if (rawLower.includes("timeout") || rawLower.includes("timed out") || rawLower.includes("504")) {
    return {
      ...base,
      code: "upstream-timeout",
      title: "连接到同步服务器超时",
      detail:
        "转发服务器等待目标同步服务器响应超时。请稍后重试，并检查同步服务器地址与网络连接。" + hintSuffix,
    };
  }

  if (
    rawLower.includes("upstream connection failed") ||
    rawLower.includes("upstream-unreachable") ||
    rawLower.includes("upstream unreachable") ||
    rawLower.includes("econnrefused") ||
    rawLower.includes("enotfound") ||
    rawLower.includes("ehostunreach") ||
    rawLower.includes("connection refused") ||
    rawLower.includes("fetch failed")
  ) {
    return {
      ...base,
      code: "upstream-unreachable",
      title: "转发服务器无法访问同步服务器",
      detail:
        `转发服务器无法连接到目标同步服务器${reason ? `（${reason}）` : ""}。请检查同步服务器地址与端口是否可从公网访问，或改用可访问该地址的自建 relay。` +
        DIRECT_ALTERNATIVE_HINT +
        hintSuffix,
    };
  }

  if (
    rawLower.includes("relay_allowed_hosts") ||
    rawLower.includes("target host is not") ||
    rawLower.includes("no sync target") ||
    rawLower.includes("invalid target") ||
    rawLower.includes("invalid-target") ||
    rawLower.includes("target-not-allowed") ||
    rawLower.includes("relay-config") ||
    rawLower.includes("relay configuration") ||
    rawLower.includes("request body too large") ||
    rawLower.includes("request-body-too-large") ||
    rawLower.includes("target protocol") ||
    rawLower.includes("target must not") ||
    rawLower.includes("allowed")
  ) {
    return {
      ...base,
      code: input.rawCode || "relay-config",
      title: "转发服务器配置错误",
      detail:
        `转发服务器拒绝转发到该同步服务器${reason ? `（${reason}）` : ""}。请检查转发服务器配置（例如 RELAY_ALLOWED_HOSTS 是否允许该同步服务器地址）。` +
        hintSuffix,
    };
  }

  return {
    ...base,
    code: input.rawCode || "relay-error",
    title: "转发服务器返回错误",
    detail:
      `转发服务器返回错误${status ? `（HTTP ${status}）` : ""}${reason ? `：${reason}` : "。"}` + hintSuffix,
  };
}

function probeTimeoutFailure(): RelayPreflightFailure {
  return {
    code: "probe-timeout",
    status: 0,
    origin: "probe-timeout",
    title: "连接到同步服务器超时",
    detail:
      "检测转发服务器与同步服务器连通性超时。请检查转发服务器地址、网络连接，以及同步服务器是否可从转发服务器访问。",
  };
}

/** Build the probe URL: `<relay>/t/<base64url(target)>/health`. */
export function relayProbeUrl(relayUrl: string, targetUrl: string): string {
  return buildRelayEndpoint(relayUrl, targetUrl) + "health";
}

/**
 * Probe the relay endpoint for reachability before login/sync.
 * Never throws: network/CORS failures of the probe return { ok: true } so the
 * normal login/sync path reports genuine network errors.
 */
export async function checkRelayReachability(
  relayUrl: string,
  targetUrl: string,
  options: RelayPreflightOptions = {},
): Promise<RelayPreflightResult> {
  const fetchImpl =
    options.fetchImpl ?? (typeof fetch === "function" ? fetch.bind(globalThis) : undefined);
  if (!fetchImpl) return { ok: true };
  let url: string;
  try {
    url = relayProbeUrl(relayUrl, targetUrl);
  } catch {
    return { ok: true };
  }
  const timeoutMs = Math.max(50, options.timeoutMs ?? RELAY_PREFLIGHT_TIMEOUT_MS);
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    if (typeof AbortController === "function") {
      controller = new AbortController();
      timer = setTimeout(() => {
        try {
          controller?.abort();
        } catch {
          // ignore
        }
      }, timeoutMs);
    }
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "GET",
        cache: "no-store",
        credentials: "omit",
        redirect: "follow",
        signal: controller?.signal,
      });
    } catch (err) {
      const name = err && typeof err === "object" ? String((err as { name?: unknown }).name ?? "") : "";
      if (name === "AbortError" || name === "TimeoutError") {
        return { ok: false, failure: probeTimeoutFailure() };
      }
      // CORS / DNS / connection failure of the probe itself: fall back to the
      // normal login path (do not block real AnkiWeb/self-hosted servers).
      return { ok: true };
    }
    let text = "";
    try {
      text = await res.text();
    } catch {
      text = "";
    }
    const status = res.status;
    let relayHeader: string | null = null;
    try {
      relayHeader = res.headers?.get("x-anki-relay-error") ?? null;
    } catch {
      relayHeader = null;
    }
    const json = tryParseJson(text);
    const rawCode = str(json?.code) ?? str(json?.errorCode) ?? str(json?.error_code);
    const jsonError = str(json?.error) ?? str(json?.message);
    const jsonDetail = str(json?.detail);
    const jsonHint = str(json?.hint);
    const trimmed = text.trim();
    const legacyCfCode = /^error code:\s*\d+/i.test(trimmed) || /^error code:\s*\d+/i.test(trimmed.replace(/^"|"$/g, ""));
    const legacyCfJson = jsonError ? /^error code:\s*\d+/i.test(jsonError) : false;
    const jsonIsRelay = json !== null && (rawCode !== undefined || jsonError !== undefined);

    // 1) Explicit relay error header (cloudflare/relay agent exposes this on
    //    every relay-generated error response; readable when CORS exposes it).
    if (relayHeader) {
      return {
        ok: false,
        failure: describeFailure({
          status,
          origin: "relay-json",
          rawCode: rawCode ?? relayHeader,
          error: jsonError ?? relayHeader,
          detail: jsonDetail,
          hint: jsonHint,
        }),
      };
    }

    // 2) Legacy Cloudflare/Worker 403 with "error code: 1003" text or JSON.
    if (status === 403 && (legacyCfCode || legacyCfJson)) {
      return {
        ok: false,
        failure: describeFailure({
          status,
          origin: "legacy-cloudflare",
          rawCode: rawCode,
          error: jsonError ?? trimmed.slice(0, 120),
          detail: jsonDetail,
          hint: jsonHint,
          legacyText: trimmed.slice(0, 120),
        }),
      };
    }

    // 3) Any 4xx/5xx JSON from the relay carrying our relay fields
    //    ({error, code, detail, hint} or code/error) — includes the current
    //    Worker's 502 {error:'upstream connection failed', detail} and 504
    //    {error:'upstream timeout'}, plus target/config errors.
    if (status >= 400 && jsonIsRelay && (rawCode !== undefined || status >= 500 || isRelayErrorShape(json))) {
      return {
        ok: false,
        failure: describeFailure({
          status,
          origin: status === 403 || status === 400 ? "relay-config" : "relay-json",
          rawCode,
          error: jsonError,
          detail: jsonDetail,
          hint: jsonHint,
        }),
      };
    }

    // 4) Cloudflare edge error statuses without JSON (520-527) — origin
    //    unreachable / TLS handshake / timeout at the edge.
    if (status >= 520 && status <= 527) {
      return {
        ok: false,
        failure: describeFailure({
          status,
          origin: "cloudflare-edge",
          error: jsonError ?? (trimmed.slice(0, 160) || undefined),
        }),
      };
    }

    // 2xx/3xx/404/405/other: ordinary response -> let the core proceed.
    return { ok: true };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isRelayErrorShape(json: Record<string, unknown>): boolean {
  const code = str(json.code);
  if (code && /^(raw-ip|cloudflare|upstream|relay|target|invalid|request|config|proxy)/i.test(code)) return true;
  const err = str(json.error);
  if (!err) return false;
  return /upstream|relay|cloudflare|target|allowed|invalid target|too large|error code/i.test(err);
}

/* ==========================================================================
 * Client-direct mode diagnostics (advanced; browser talks to the target)
 * ========================================================================== */

export type DirectProbeKind = "ok" | "http-error" | "timeout" | "mixed-content" | "network" | "invalid";

export interface DirectProbeResult {
  kind: DirectProbeKind;
  /** HTTP status when a response was readable. */
  status?: number;
  /** Friendly Chinese diagnostic shown under the "测试直连" button. */
  message: string;
}

export const DIRECT_PROBE_TIMEOUT_MS = 5000;

/** Probe failure copy (stand-alone constants so the i18n extractor wraps them). */
const DIRECT_PROBE_MIXED_FAILURE =
  "直连测试未通过：可能是混合内容拦截（HTTPS 页面直连 HTTP 目标），也可能是目标未允许跨域访问。请改用 HTTPS 同步服务器（或 Cloudflare Tunnel），或在本地 HTTP 页面/允许不安全内容的浏览器设置下使用直连；并确认目标已允许 CORS 预检（OPTIONS → 204 + Access-Control-Allow-*）、POST 响应带 Access-Control-Allow-Origin 与 Access-Control-Expose-Headers: anki-original-size, location, content-type，或浏览器扩展/环境已生效。";

const DIRECT_PROBE_NETWORK_FAILURE =
  "直连测试未通过：浏览器无法读取同步服务器的响应。可能原因：① 目标未允许跨域（需要对 OPTIONS /sync/*、/msync/* 返回 204 + Access-Control-Allow-*，且 POST 响应带 Access-Control-Allow-Origin 与 Access-Control-Expose-Headers: anki-original-size, location, content-type）；② 浏览器扩展/环境未生效；③ 网络不可达或证书无效。若 /health 未放行跨域但 /sync/* 已允许，仍可能可以同步，请以实际登录结果为准。";

/** Loopback hosts are potentially trustworthy, so HTTPS pages may fetch them. */
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host.startsWith("127.") ||
    host === "::1" ||
    host === "0.0.0.0"
  );
}

/**
 * Whether the current page (HTTPS) would block a direct request to targetUrl
 * because of the browser mixed-content policy. `location` can be injected to
 * exercise it outside a browser.
 */
export function isMixedContentRisk(
  targetUrl: string | null | undefined,
  location?: { protocol?: string } | null,
): boolean {
  const base = tryNormalizeTargetBase(targetUrl);
  if (!base) return false;
  let target: URL;
  try {
    target = new URL(base);
  } catch {
    return false;
  }
  if (target.protocol !== "http:") return false;
  if (isLoopbackHost(target.hostname)) return false;
  const loc = location !== undefined ? location : typeof window !== "undefined" ? window.location : null;
  return loc?.protocol === "https:";
}

/**
 * "测试直连" probe for the server settings view: GET <target>/health with
 * no-store / omit credentials / short timeout. Never throws. A readable
 * response proves network + CORS work; a TypeError is reported as network/CORS
 * failure or mixed-content risk (when applicable). `fetchImpl`/`timeoutMs`
 * are injectable for tests.
 */
export async function probeDirectTarget(
  targetUrl: string | null | undefined,
  options: RelayPreflightOptions = {},
): Promise<DirectProbeResult> {
  const base = tryNormalizeTargetBase(targetUrl);
  if (!base) {
    return { kind: "invalid", message: "请输入有效的同步服务器地址（http(s)://…）。" };
  }
  const normalized = normalizeTargetBase(targetUrl);
  const fetchImpl =
    options.fetchImpl ?? (typeof fetch === "function" ? fetch.bind(globalThis) : undefined);
  if (!fetchImpl) {
    return { kind: "network", message: "当前环境无法发起网络请求。" };
  }
  const mixedRisk = isMixedContentRisk(normalized);
  const ankiWeb = isAnkiWebTarget(normalized);
  const ankiHint = ankiWeb
    ? "提示：AnkiWeb 官方服务器不支持从浏览器直接访问（未允许跨域预检），请保持使用服务器转发。"
    : "";
  const failureMessage = () => {
    if (mixedRisk) {
      return DIRECT_PROBE_MIXED_FAILURE + ankiHint;
    }
    return DIRECT_PROBE_NETWORK_FAILURE + ankiHint;
  };

  const timeoutMs = Math.max(50, options.timeoutMs ?? DIRECT_PROBE_TIMEOUT_MS);
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    if (typeof AbortController === "function") {
      controller = new AbortController();
      timer = setTimeout(() => {
        try {
          controller?.abort();
        } catch {
          // ignore
        }
      }, timeoutMs);
    }
    let res: Response;
    try {
      res = await fetchImpl(normalized + "health", {
        method: "GET",
        cache: "no-store",
        credentials: "omit",
        redirect: "follow",
        signal: controller?.signal,
      });
    } catch (err) {
      const name = err && typeof err === "object" ? String((err as { name?: unknown }).name ?? "") : "";
      if (name === "AbortError" || name === "TimeoutError") {
        return { kind: "timeout", message: "连接超时：请检查同步服务器地址与网络连接。" };
      }
      return { kind: mixedRisk ? "mixed-content" : "network", message: failureMessage() };
    }
    const status = res.status;
    if (status >= 500) {
      return {
        kind: "http-error",
        status,
        message: `已连接到同步服务器，但服务器返回 HTTP ${status}；请检查同步服务器状态与日志。`,
      };
    }
    let message = `直连可达：同步服务器返回 HTTP ${status}。`;
    if (status === 404 || status === 405) {
      message += "（/health 不可用不影响同步；请以实际登录结果为准。）";
    } else if (status === 401 || status === 403) {
      message += "（浏览器已能跨域读取该服务器响应；/health 返回此状态不影响同步。）";
    }
    message += "（提示：登录/同步还要求目标在 POST 响应中暴露 anki-original-size 头：Access-Control-Expose-Headers: anki-original-size, location, content-type。）";
    if (mixedRisk) {
      message += "（注意：HTTPS 页面直连 HTTP 目标属于混合内容，当前环境已允许；其他浏览器或环境可能被拦截。）";
    }
    if (ankiWeb) {
      message += "（AnkiWeb 官方服务器不支持浏览器直连；请保持使用服务器转发。）";
    }
    return { kind: "ok", status, message };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Build a RelayFailureLike for errors.ts when only a raw relay message is available. */
export function relayFailureFromUnknown(err: unknown): RelayFailureLike | undefined {
  if (err && typeof err === "object") {
    const failure = (err as { relayFailure?: unknown }).relayFailure;
    if (failure && typeof failure === "object") return failure as RelayFailureLike;
  }
  return undefined;
}
