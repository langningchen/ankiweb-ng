/**
 * Relay endpoint helpers.
 *
 * The browser core never talks to the target sync server directly. It talks to
 * the relay server using an encoded endpoint:
 *
 *   <relayBase>/t/<base64url(targetBase)>/
 *
 * where targetBase is the absolute http(s) target URL without a trailing slash
 * and the token is UTF-8 base64url **without** padding. The relay decodes the
 * token and forwards the rest of the path to the target (e.g.
 * `.../sync/hostKey`). All sync RPCs (login/status/collection/full sync/media)
 * use the same derived endpoint.
 */
import type { SyncAccount, SyncConnectionMode } from "./types.ts";

/**
 * Fallback relay base used outside a browser (Node tests / SSR): the standalone
 * local relay. In a browser the default relay is the current origin, so the app
 * served by the combined Node server (server/app.mjs) or the Cloudflare Worker
 * uses its own same-origin /t/ endpoint without configuration.
 */
export const FALLBACK_RELAY_URL = "http://127.0.0.1:8081/";

/**
 * Resolve the default relay base: same origin as the page (http/https) with a
 * trailing slash, else FALLBACK_RELAY_URL. Exported for tests; accepts an
 * explicit location-like object so it can be exercised without a browser.
 */
export function resolveDefaultRelayUrl(
  location?: { protocol?: string; origin?: string } | null,
): string {
  const loc =
    location !== undefined
      ? location
      : typeof window !== "undefined"
        ? window.location
        : null;
  if (
    loc &&
    (loc.protocol === "http:" || loc.protocol === "https:") &&
    typeof loc.origin === "string" &&
    loc.origin !== "" &&
    loc.origin !== "null"
  ) {
    return loc.origin + "/";
  }
  return FALLBACK_RELAY_URL;
}

/** Default relay base: current origin in a browser, local relay (8081) otherwise. */
export const DEFAULT_RELAY_URL = resolveDefaultRelayUrl();
export const DEFAULT_TARGET_URL = "https://sync.ankiweb.net/";

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

function stripTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, "");
}

/** UTF-8 safe base64url without padding. */
export function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Decode base64url (padding optional) back to UTF-8 text; null when malformed. */
export function base64UrlDecode(token: string): string | null {
  try {
    const raw = token.trim();
    if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(raw)) return null;
    const clean = raw.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
    if (!/^[A-Za-z0-9+/]*$/.test(clean)) return null;
    const padded = clean + "=".repeat((4 - (clean.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname) return null;
    // Same restrictions as server/relay.mjs parseTargetBase: no credentials/query/hash.
    if (url.username || url.password || url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * Normalize a relay server address to its origin (no trailing slash, no path).
 * Returns null when the value is not a valid http(s) URL or carries a path
 * prefix: the relay only decodes targets for paths starting with `/t/`, so an
 * origin such as the current page origin (or `http://127.0.0.1:8081/`) is required.
 */
export function tryNormalizeRelayBase(raw: string | null | undefined): string | null {
  let value = (raw ?? "").trim();
  if (!value) return null;
  if (!SCHEME_RE.test(value)) value = "http://" + value;
  const url = parseHttpUrl(value);
  if (!url) return null;
  const path = stripTrailingSlashes(url.pathname);
  if (path !== "") return null;
  return url.origin;
}

/** Normalize a relay address for storage (base + "/"); falls back to the default. */
export function normalizeRelayBase(raw: string | null | undefined): string {
  const base = tryNormalizeRelayBase(raw) ?? stripTrailingSlashes(DEFAULT_RELAY_URL);
  return base + "/";
}

/** Plain base form (no trailing slash) of the relay URL. */
export function relayBaseOf(relayUrl: string | null | undefined): string {
  return stripTrailingSlashes(normalizeRelayBase(relayUrl));
}

/**
 * Normalize a target sync server address to a base URL without a trailing slash
 * (path prefix allowed). Returns null when invalid.
 *
 * Scheme-less input is accepted: local hosts (localhost/127.x/[::1]) default to
 * http://, everything else to https://.
 */
export function tryNormalizeTargetBase(raw: string | null | undefined): string | null {
  let value = (raw ?? "").trim();
  if (!value) return null;
  if (!SCHEME_RE.test(value)) {
    const host = value.split(/[/?#]/)[0].toLowerCase();
    const local =
      host === "localhost" ||
      host.startsWith("localhost:") ||
      /^127\./.test(host) ||
      host === "[::1]" ||
      host.startsWith("[::1]:") ||
      host === "0.0.0.0" ||
      host.startsWith("0.0.0.0:");
    value = (local ? "http://" : "https://") + value;
  }
  const url = parseHttpUrl(value);
  if (!url) return null;
  const path = stripTrailingSlashes(url.pathname);
  return url.origin + path;
}

/** Target base for token encoding (no trailing slash, never null). */
export function targetBaseOf(targetUrl: string | null | undefined): string {
  return tryNormalizeTargetBase(targetUrl) ?? stripTrailingSlashes(DEFAULT_TARGET_URL);
}

/** Normalize target address for storage (base + "/"); falls back to AnkiWeb. */
export function normalizeTargetBase(targetUrl: string | null | undefined): string {
  return targetBaseOf(targetUrl) + "/";
}

/**
 * Derive the endpoint passed to the core:
 *   <relayBase>/t/<base64url(targetBase)>/
 */
export function buildRelayEndpoint(
  relayUrl: string | null | undefined,
  targetUrl: string | null | undefined,
): string {
  const relayBase = relayBaseOf(relayUrl);
  const targetBase = targetBaseOf(targetUrl);
  return relayBase + "/t/" + base64UrlEncode(targetBase) + "/";
}

/**
 * Direct (client-side) endpoint passed to the core: the target sync server base
 * itself (no relay token). Advanced mode: the browser talks straight to the
 * target, so the target must allow CORS/preflight (or the browser environment /
 * an extension must), and mixed-content rules still apply.
 */
export function buildDirectEndpoint(targetUrl: string | null | undefined): string {
  return normalizeTargetBase(targetUrl);
}

/** Derive the endpoint passed to the core according to the connection mode. */
export function buildSyncEndpoint(
  mode: SyncConnectionMode | undefined,
  relayUrl: string | null | undefined,
  targetUrl: string | null | undefined,
): string {
  return mode === "direct" ? buildDirectEndpoint(targetUrl) : buildRelayEndpoint(relayUrl, targetUrl);
}

/** Connection mode of an account; legacy accounts without `mode` are relay. */
export function connectionModeOf(
  account: Pick<SyncAccount, "mode"> | null | undefined,
): SyncConnectionMode {
  return account?.mode === "direct" ? "direct" : "relay";
}

export interface RelayEndpointInfo {
  /** Relay base URL with trailing slash. */
  relayUrl: string;
  /** Decoded target base URL with trailing slash; null if the token is not a valid target. */
  targetUrl: string | null;
}

/**
 * Parse an endpoint of the form `<relay>/t/<token>/...`.
 * When `relayUrl` is given, the relay part must match it.
 */
export function parseRelayEndpoint(endpoint: string, relayUrl?: string): RelayEndpointInfo | null {
  const ep = (endpoint ?? "").trim();
  if (!ep) return null;
  const url = parseHttpUrl(ep);
  if (!url) return null;
  const match = url.pathname.match(/^(.*)\/t\/([^/]+)(?:\/|$)/);
  if (!match) return null;
  const relayBase = tryNormalizeRelayBase(url.origin + match[1]);
  if (!relayBase) return null;
  if (relayUrl !== undefined) {
    const expected = tryNormalizeRelayBase(relayUrl);
    if (!expected || relayBase !== expected) return null;
  }
  const decoded = base64UrlDecode(match[2]);
  const targetBase = decoded ? tryNormalizeTargetBase(decoded) : null;
  return {
    relayUrl: relayBase + "/",
    targetUrl: targetBase ? targetBase + "/" : null,
  };
}

export interface EndpointUpdate {
  relayUrl?: string;
  targetUrl?: string;
}

/**
 * Interpret an endpoint reported by the core (`newEndpoint` from
 * SyncStatus/SyncCollection, or `SyncAuth.endpoint` from SyncLogin).
 *
 * - Relay-style URL (`<relay>/t/<token>/...`): keep the relay URL "as is" by
 *   decoding the token back into targetUrl (and updating relayUrl if the relay
 *   part changed). The endpoint is always derived from relayUrl + targetUrl, so
 *   preserving the relay URL is equivalent to preserving the decoded target.
 * - A bare relay base (same as the current relay, or without /t/): ignored.
 * - Any other absolute http(s) URL is treated as a target server URL (e.g. a
 *   shard returned by AnkiWeb): save it as the new targetUrl and recompute the
 *   relay endpoint on the next call.
 *
 * Returns the patch to persist, or null when nothing changed / unrecognizable.
 */
export function resolveEndpointUpdate(
  account: Pick<SyncAccount, "relayUrl" | "targetUrl">,
  newEndpoint: string | null | undefined,
  mode: SyncConnectionMode = "relay",
): EndpointUpdate | null {
  const ep = (newEndpoint ?? "").trim();
  if (!ep) return null;
  const url = parseHttpUrl(ep);
  if (!url) return null;

  const currentRelay = normalizeRelayBase(account.relayUrl);
  const currentTarget = normalizeTargetBase(account.targetUrl);

  if (mode === "direct") {
    // Direct mode talks to the target server itself. Relay-style endpoints
    // (/t/<token>/...) do not apply here and are ignored; any other absolute
    // http(s) endpoint reported by the server (e.g. a shard) becomes the new
    // target URL. relayUrl is kept for when the user switches back to relay.
    if (parseRelayEndpoint(ep)) return null;
    const newTargetBase = tryNormalizeTargetBase(ep);
    if (!newTargetBase) return null;
    const newTarget = newTargetBase + "/";
    return newTarget === currentTarget ? null : { targetUrl: newTarget };
  }

  // 1) Relay-style endpoint: /t/<token>/...
  const parsed = parseRelayEndpoint(ep);
  if (parsed && (parsed.targetUrl !== null || parsed.relayUrl === currentRelay)) {
    const patch: EndpointUpdate = {};
    if (parsed.relayUrl !== currentRelay) patch.relayUrl = parsed.relayUrl;
    if (parsed.targetUrl && parsed.targetUrl !== currentTarget) patch.targetUrl = parsed.targetUrl;
    return patch.relayUrl || patch.targetUrl ? patch : null;
  }

  // 2) Bare relay URL (no target token): nothing to change.
  const epBase = url.origin + stripTrailingSlashes(url.pathname);
  if (epBase === stripTrailingSlashes(currentRelay)) return null;

  // 3) Treat as a target server URL and recompute the relay endpoint.
  const newTargetBase = tryNormalizeTargetBase(ep);
  if (!newTargetBase) return null;
  const newTarget = newTargetBase + "/";
  if (newTarget === currentTarget) return null;
  return { targetUrl: newTarget };
}

/** Human readable relay description used in the UI: relay base + " (经 /t/<token>/ 转发)" not needed. */
export function describeTargetUrl(targetUrl: string | null | undefined): string {
  return normalizeTargetBase(targetUrl);
}
