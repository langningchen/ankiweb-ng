/**
 * Unit tests for the sync controller / account / endpoint / error logic.
 * Uses Vite's SSR module loader so "@/..." aliases and TS work without wasm,
 * with a stubbed "@/core" module and an injected mock RPC client.
 *
 * Run: node --experimental-strip-types --test src/features/sync/__tests__/sync-controller.test.ts
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

class MemoryStorage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

interface RpcCall {
  service: string;
  method: string;
  request: any;
}

type RpcHandler = (request: any, call: RpcCall) => unknown | Promise<unknown>;

class MockCore {
  calls: RpcCall[] = [];
  handlers = new Map<string, RpcHandler>();
  profileId: string | null = "p1";
  lifecycle: string[] = [];

  on(method: string, handler: RpcHandler): void {
    this.handlers.set(method, handler);
  }

  rpc = async (service: string, method: string, request?: unknown): Promise<any> => {
    const call: RpcCall = { service, method, request };
    this.calls.push(call);
    const handler = this.handlers.get(method);
    if (!handler) throw new Error("No mock handler for " + method);
    return await handler(request, call);
  };

  getState = () => ({ profileId: this.profileId });
  closeProfile = async () => {
    this.lifecycle.push("close");
    this.profileId = null;
  };
  openProfile = async (id?: string) => {
    this.lifecycle.push("open:" + String(id));
    this.profileId = id ?? this.profileId;
    return { id: this.profileId };
  };

  methods(): string[] {
    return this.calls.map((c) => c.method);
  }
}

let mock: MockCore;
let storage: MemoryStorage;
let endpoint: any;
let errors: any;
let account: any;
let controller: any;
let preflight: any;
let prefs: any;
let overlay: any;

before(async () => {
  storage = new MemoryStorage();
  (globalThis as any).localStorage = storage;
  mock = new MockCore();
  (globalThis as any).__ankiSyncStub = mock;

  const server = await createServer({
    root: ROOT,
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
    plugins: [
      {
        name: "stub-core",
        enforce: "pre",
        resolveId(id: string) {
          if (id === "@/core") return "\0sync-test-core";
          return null;
        },
        load(id: string) {
          if (id === "\0sync-test-core") {
            return "export const anki = globalThis.__ankiSyncStub; export default anki;";
          }
          return null;
        },
      },
    ],
    resolve: { alias: { "@": path.join(ROOT, "src") } },
  });
  (globalThis as any).__viteServer = server;

  endpoint = await server.ssrLoadModule("/src/features/sync/endpoint.ts");
  errors = await server.ssrLoadModule("/src/features/sync/errors.ts");
  account = await server.ssrLoadModule("/src/features/sync/account.ts");
  prefs = await server.ssrLoadModule("/src/features/sync/prefs.ts");
  overlay = await server.ssrLoadModule("/src/features/sync/overlay-store.ts");
  preflight = await server.ssrLoadModule("/src/features/sync/preflight.ts");
  controller = await server.ssrLoadModule("/src/features/sync/controller.ts");
});

after(async () => {
  const server = (globalThis as any).__viteServer;
  if (server) await server.close();
});

beforeEach(() => {
  storage.clear();
  mock = new MockCore();
  (globalThis as any).__ankiSyncStub = mock;
  controller.logout("p1");
  controller.logout("p2");
  controller.clearSyncError();
  overlay?.closeSyncOverlay?.();
  prefs?.setSyncPrefs({ autoOnOpen: true, autoOnClose: true, syncMedia: true });
});

const AUTH = { hkey: "hk-123", endpoint: "relay-endpoint" };

function rpcError(kind: string, message: string): Error {
  const err = new Error(message) as Error & { kind?: string };
  err.kind = kind;
  return err;
}

async function seedAccount(overrides: Record<string, unknown> = {}): Promise<any> {
  const saved = account.setSyncAccount(
    {
      username: "alice",
      hkey: "hk-123",
      relayUrl: "http://127.0.0.1:8081/",
      targetUrl: "https://sync.ankiweb.net/",
      lastSyncAt: null,
      hostNumber: null,
      ...overrides,
    },
    "p1",
  );
  assert.ok(saved, "seedAccount saves");
  controller.refreshSyncAccount("p1");
  return saved;
}

/* ========================================================================== */
/* endpoint.ts                                                                 */
/* ========================================================================== */

test("base64url encodes UTF-8 without padding and round-trips", () => {
  const token = endpoint.base64UrlEncode("https://sync.ankiweb.net");
  assert.equal(token, "aHR0cHM6Ly9zeW5jLmFua2l3ZWIubmV0");
  assert.ok(!token.includes("="));
  assert.equal(endpoint.base64UrlDecode(token), "https://sync.ankiweb.net");
  assert.equal(endpoint.base64UrlDecode(token + "="), "https://sync.ankiweb.net");
  // non-ASCII target survives
  const uni = endpoint.base64UrlEncode("http://例子.test/同步");
  assert.equal(endpoint.base64UrlDecode(uni), "http://例子.test/同步");
});

test("buildRelayEndpoint encodes the target base without trailing slash", () => {
  const ep = endpoint.buildRelayEndpoint("http://127.0.0.1:8081/", "https://sync.ankiweb.net/");
  assert.equal(ep, "http://127.0.0.1:8081/t/aHR0cHM6Ly9zeW5jLmFua2l3ZWIubmV0/");
  // trailing slashes / missing scheme are normalized
  assert.equal(
    endpoint.buildRelayEndpoint("127.0.0.1:8081", "sync.ankiweb.net"),
    "http://127.0.0.1:8081/t/aHR0cHM6Ly9zeW5jLmFua2l3ZWIubmV0/",
  );
  // target with path: http(s) preserved, trailing slash stripped before encoding
  const local = endpoint.buildRelayEndpoint("http://relay.local:8081/", "http://localhost:27701/");
  assert.equal(local, "http://relay.local:8081/t/" + endpoint.base64UrlEncode("http://localhost:27701") + "/");
  // Relay addresses must be origins; path prefixes are rejected.
  assert.equal(endpoint.tryNormalizeRelayBase("http://relay.local:8081/base/"), null);
  assert.equal(
    endpoint.buildRelayEndpoint("http://relay.local:8081/base/", "http://host:27701/"),
    "http://127.0.0.1:8081/t/" + endpoint.base64UrlEncode("http://host:27701") + "/",
  );
  // Target URLs may still include a path.
  const encodedPathTarget = endpoint.buildRelayEndpoint("http://relay.local:8081/", "http://host:27701/anki/");
  assert.equal(encodedPathTarget, "http://relay.local:8081/t/" + endpoint.base64UrlEncode("http://host:27701/anki") + "/");
});

test("normalizers accept/reject addresses", () => {
  assert.equal(endpoint.normalizeRelayBase("http://127.0.0.1:8081"), "http://127.0.0.1:8081/");
  assert.equal(endpoint.normalizeTargetBase("https://sync.ankiweb.net"), "https://sync.ankiweb.net/");
  assert.equal(endpoint.normalizeTargetBase("http://localhost:27701/"), "http://localhost:27701/");
  assert.equal(endpoint.tryNormalizeRelayBase("ftp://bad"), null);
  assert.equal(endpoint.tryNormalizeTargetBase("http://user:pw@host/"), null);
  assert.equal(endpoint.tryNormalizeTargetBase("https://host/?x=1"), null);
  assert.equal(endpoint.tryNormalizeTargetBase("   "), null);
});

test("parseRelayEndpoint round-trips relay endpoints", () => {
  const ep = endpoint.buildRelayEndpoint("http://127.0.0.1:8081/", "https://sync.ankiweb.net/");
  const parsed = endpoint.parseRelayEndpoint(ep);
  assert.deepEqual(parsed, { relayUrl: "http://127.0.0.1:8081/", targetUrl: "https://sync.ankiweb.net/" });
  assert.equal(endpoint.parseRelayEndpoint(ep, "http://127.0.0.1:8081/")?.targetUrl, "https://sync.ankiweb.net/");
  assert.equal(endpoint.parseRelayEndpoint(ep, "http://127.0.0.1:9999/"), null);
  assert.equal(endpoint.parseRelayEndpoint("http://127.0.0.1:8081/sync/hostKey"), null);
});

test("resolveEndpointUpdate handles target URLs, relay URLs and junk", () => {
  const base = { relayUrl: "http://127.0.0.1:8081/", targetUrl: "https://sync.ankiweb.net/" };
  // Target URL (shard) -> new target, relay recomputed later.
  assert.deepEqual(endpoint.resolveEndpointUpdate(base, "https://sync2.ankiweb.net/"), {
    targetUrl: "https://sync2.ankiweb.net/",
  });
  // Same target -> no change.
  assert.equal(endpoint.resolveEndpointUpdate(base, "https://sync.ankiweb.net"), null);
  // Relay URL with a token for a new target -> decode and save as target.
  const relayUrl = endpoint.buildRelayEndpoint(base.relayUrl, "http://localhost:27701/");
  assert.deepEqual(endpoint.resolveEndpointUpdate(base, relayUrl), { targetUrl: "http://localhost:27701/" });
  // Current relay endpoint -> unchanged.
  assert.equal(
    endpoint.resolveEndpointUpdate(base, endpoint.buildRelayEndpoint(base.relayUrl, base.targetUrl)),
    null,
  );
  // Bare relay base -> unchanged.
  assert.equal(endpoint.resolveEndpointUpdate(base, "http://127.0.0.1:8081/"), null);
  // Empty / relative / non-http -> ignored.
  assert.equal(endpoint.resolveEndpointUpdate(base, ""), null);
  assert.equal(endpoint.resolveEndpointUpdate(base, "/sync/status"), null);
  assert.equal(endpoint.resolveEndpointUpdate(base, "ftp://host/"), null);
});

test("default relay URL is the current origin in browsers and 8081 elsewhere", () => {
  // Same-origin default for the combined Node server and the Cloudflare Worker.
  assert.equal(
    endpoint.resolveDefaultRelayUrl({ protocol: "http:", origin: "http://127.0.0.1:4173" }),
    "http://127.0.0.1:4173/",
  );
  assert.equal(
    endpoint.resolveDefaultRelayUrl({ protocol: "https:", origin: "https://ankiweb-ng.example.workers.dev" }),
    "https://ankiweb-ng.example.workers.dev/",
  );
  // Non-http(s) / opaque origins and Node (no window) fall back to the local relay.
  assert.equal(endpoint.resolveDefaultRelayUrl({ protocol: "file:", origin: "null" }), "http://127.0.0.1:8081/");
  assert.equal(endpoint.resolveDefaultRelayUrl(null), "http://127.0.0.1:8081/");
  assert.equal(endpoint.resolveDefaultRelayUrl(), "http://127.0.0.1:8081/");
  assert.equal(endpoint.FALLBACK_RELAY_URL, "http://127.0.0.1:8081/");
  // In this Node test environment there is no window: DEFAULT_RELAY_URL is the fallback.
  assert.equal(endpoint.DEFAULT_RELAY_URL, "http://127.0.0.1:8081/");

  // Same-origin endpoint building / parsing round-trips like any relay origin.
  const sameOrigin = "https://ankiweb-ng.example.workers.dev/";
  const ep = endpoint.buildRelayEndpoint(sameOrigin, "https://sync.ankiweb.net/");
  assert.equal(ep, sameOrigin + "t/" + endpoint.base64UrlEncode("https://sync.ankiweb.net") + "/");
  assert.deepEqual(endpoint.parseRelayEndpoint(ep, sameOrigin), {
    relayUrl: sameOrigin,
    targetUrl: "https://sync.ankiweb.net/",
  });
  // Explicit legacy/self-hosted relay and self-hosted target remain accepted.
  assert.equal(endpoint.tryNormalizeRelayBase("http://127.0.0.1:8081/"), "http://127.0.0.1:8081");
  assert.deepEqual(
    account.normalizeSyncEndpoints({ relayUrl: sameOrigin, targetUrl: "http://sync.example.com:27701" }),
    { relayUrl: sameOrigin, targetUrl: "http://sync.example.com:27701/" },
  );
  // Stored accounts with the old 8081 default still normalize (backward compatible).
  assert.equal(endpoint.normalizeRelayBase("http://127.0.0.1:8081/"), "http://127.0.0.1:8081/");
});

/* ========================================================================== */
/* errors.ts                                                                   */
/* ========================================================================== */

test("classifySyncError maps backend kinds and plain messages", () => {
  const authLogin = errors.classifySyncError(rpcError("SYNC_AUTH_ERROR", "Incorrect password"), "login");
  assert.equal(authLogin.auth, true);
  assert.match(authLogin.title, /用户名或密码错误/);
  assert.equal(authLogin.detail, "Incorrect password");

  const authSync = errors.classifySyncError(rpcError("SYNC_AUTH_ERROR", "AuthFailed"), "sync");
  assert.match(authSync.title, /登录已过期/);

  const net = errors.classifySyncError(rpcError("NETWORK_ERROR", "network offline"), "sync");
  assert.equal(net.network, true);
  assert.match(net.title, /无法连接同步服务器/);

  const interrupted = errors.classifySyncError(rpcError("INTERRUPTED", "interrupted"), "sync");
  assert.equal(interrupted.interrupted, true);

  const fetchErr = errors.classifySyncError(new Error("Failed to fetch"), "login");
  assert.equal(fetchErr.network, true);
  assert.match(fetchErr.title, /无法连接同步服务器/);

  const unsupported = errors.classifySyncError(
    new Error('Unknown RPC service "SyncService". Known services: CollectionService'),
    "sync",
  );
  assert.equal(unsupported.unsupported, true);
  assert.match(unsupported.title, /不支持同步功能/);

  const generic = errors.classifySyncError(rpcError("SYNC_OTHER_ERROR", "Something odd"), "sync");
  assert.match(generic.title, /同步失败/);
  assert.equal(generic.detail, "Something odd");

  // Same kind classifies differently for media (non-fatal wording).
  const media = errors.classifySyncError(new Error("boom"), "media");
  assert.match(media.title, /集合数据已同步/);
});

/* ========================================================================== */
/* account.ts                                                                  */
/* ========================================================================== */

test("account storage round-trips under ankiweb-ng.sync.<profileId>", () => {
  const saved = account.setSyncAccount(
    {
      username: "alice",
      hkey: "hk-123",
      relayUrl: "http://127.0.0.1:8081",
      targetUrl: "https://sync.ankiweb.net",
      lastSyncAt: 1700000000000,
      hostNumber: 7,
    },
    "p1",
  );
  assert.ok(saved);
  assert.equal(saved.relayUrl, "http://127.0.0.1:8081/");
  assert.equal(saved.targetUrl, "https://sync.ankiweb.net/");
  const raw = JSON.parse(storage.getItem("ankiweb-ng.sync.p1") as string);
  assert.deepEqual(raw, {
    username: "alice",
    hkey: "hk-123",
    relayUrl: "http://127.0.0.1:8081/",
    targetUrl: "https://sync.ankiweb.net/",
    mode: "relay",
    lastSyncAt: 1700000000000,
    hostNumber: 7,
  });

  const loaded = account.getSyncAccount("p1");
  assert.deepEqual(loaded, saved);
  assert.equal(account.getSyncAccount("other"), null);

  const auth = account.getSyncAuth("p1");
  assert.equal(auth.hkey, "hk-123");
  assert.equal(auth.endpoint, endpoint.buildRelayEndpoint(saved.relayUrl, saved.targetUrl));

  account.updateSyncAccount({ lastSyncAt: 42, hostNumber: 9 }, "p1");
  assert.equal(account.getSyncAccount("p1").lastSyncAt, 42);
  assert.equal(account.getSyncAccount("p1").hostNumber, 9);

  account.clearSyncAccount("p1");
  assert.equal(account.getSyncAccount("p1"), null);
  assert.equal(account.getSyncAuth("p1"), null);
  assert.equal(storage.getItem("ankiweb-ng.sync.p1"), null);
});

test("account storage tolerates corrupt JSON and missing optional fields", () => {
  storage.setItem("ankiweb-ng.sync.p1", "{not json");
  assert.equal(account.getSyncAccount("p1"), null);
  storage.setItem("ankiweb-ng.sync.p1", JSON.stringify({ username: "bob", hkey: "hk" }));
  const loaded = account.getSyncAccount("p1");
  assert.equal(loaded.relayUrl, "http://127.0.0.1:8081/");
  assert.equal(loaded.targetUrl, "https://sync.ankiweb.net/");
  assert.equal(loaded.lastSyncAt, null);
  assert.equal(loaded.hostNumber, null);
  storage.setItem("ankiweb-ng.sync.p1", JSON.stringify({ username: "", hkey: "hk" }));
  assert.equal(account.getSyncAccount("p1"), null);
});

/* ========================================================================== */
/* login / logout                                                              */
/* ========================================================================== */

test("login sends SyncLogin through the relay endpoint and stores the account", async () => {
  mock.on("SyncLogin", (req) => ({
    hkey: "hk-new",
    endpoint: req.endpoint,
  }));
  const result = await controller.login({
    username: "alice",
    password: "secret",
    relayUrl: "http://127.0.0.1:8081/",
    targetUrl: "https://sync.ankiweb.net/",
    profileId: "p1",
    client: mock,
  });
  assert.equal(result.ok, true);
  assert.equal(result.account.hkey, "hk-new");
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].service, "SyncService");
  assert.equal(mock.calls[0].method, "SyncLogin");
  assert.deepEqual(mock.calls[0].request, {
    username: "alice",
    password: "secret",
    endpoint: "http://127.0.0.1:8081/t/aHR0cHM6Ly9zeW5jLmFua2l3ZWIubmV0/",
  });
  const stored = account.getSyncAccount("p1");
  assert.equal(stored.username, "alice");
  assert.equal(stored.hkey, "hk-new");
  assert.equal(stored.relayUrl, "http://127.0.0.1:8081/");
  assert.equal(stored.targetUrl, "https://sync.ankiweb.net/");
  assert.equal(stored.lastSyncAt, null);
  assert.equal(controller.getSyncRuntimeState().account.username, "alice");
});

test("login normalizes a returned target endpoint", async () => {
  mock.on("SyncLogin", () => ({ hkey: "hk", endpoint: "https://sync9.ankiweb.net/" }));
  const result = await controller.login({
    username: "alice",
    password: "secret",
    profileId: "p1",
    client: mock,
  });
  assert.equal(result.ok, true);
  assert.equal(result.account.targetUrl, "https://sync9.ankiweb.net/");
  // Subsequent derived endpoint must encode the new target.
  assert.equal(
    account.getSyncAuth("p1").endpoint,
    endpoint.buildRelayEndpoint("http://127.0.0.1:8081/", "https://sync9.ankiweb.net/"),
  );
});

test("login reports friendly errors for bad credentials, network failures and validation", async () => {
  mock.on("SyncLogin", () => {
    throw rpcError("SYNC_AUTH_ERROR", "Incorrect password");
  });
  const bad = await controller.login({
    username: "alice",
    password: "wrong",
    profileId: "p1",
    client: mock,
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.errorKind, "SYNC_AUTH_ERROR");
  assert.match(bad.error, /用户名或密码错误/);
  assert.equal(account.getSyncAccount("p1"), null);
  assert.match(controller.getSyncRuntimeState().error, /用户名或密码错误/);
  assert.equal(controller.getSyncRuntimeState().syncing, false);

  mock.on("SyncLogin", () => {
    throw rpcError("NETWORK_ERROR", "connection refused");
  });
  const net = await controller.login({ username: "alice", password: "secret", profileId: "p1", client: mock });
  assert.equal(net.ok, false);
  assert.match(net.error, /无法连接同步服务器/);

  const callsBefore = mock.calls.length;
  const empty = await controller.login({ username: " ", password: "", profileId: "p1", client: mock });
  assert.equal(empty.ok, false);
  assert.equal(empty.errorKind, "VALIDATION");
  assert.match(empty.error, /请输入用户名和密码/);
  const badRelay = await controller.login({
    username: "alice",
    password: "secret",
    relayUrl: "ftp://bad",
    profileId: "p1",
    client: mock,
  });
  assert.equal(badRelay.ok, false);
  assert.match(badRelay.error, /转发服务器地址格式不正确/);
  const badTarget = await controller.login({
    username: "alice",
    password: "secret",
    targetUrl: "not a url ::",
    profileId: "p1",
    client: mock,
  });
  assert.equal(badTarget.ok, false);
  assert.match(badTarget.error, /同步服务器地址格式不正确/);
  assert.equal(mock.calls.length, callsBefore, "validation must not call RPC");
});

test("login uses defaults when addresses are omitted", async () => {
  mock.on("SyncLogin", () => ({ hkey: "hk" }));
  const result = await controller.login({ username: "alice", password: "secret", profileId: "p1", client: mock });
  assert.equal(result.ok, true);
  assert.equal(result.account.relayUrl, "http://127.0.0.1:8081/");
  assert.equal(result.account.targetUrl, "https://sync.ankiweb.net/");
  assert.equal(mock.calls[0].request.endpoint, "http://127.0.0.1:8081/t/aHR0cHM6Ly9zeW5jLmFua2l3ZWIubmV0/");
});

test("logout clears the stored account and runtime state", async () => {
  await seedAccount();
  controller.logout("p1");
  assert.equal(account.getSyncAccount("p1"), null);
  const state = controller.getSyncRuntimeState();
  assert.equal(state.account, null);
  assert.equal(state.phase, "idle");
  assert.equal(state.error, null);
});

/* ========================================================================== */
/* syncNow                                                                     */
/* ========================================================================== */

test("normal sync: SyncCollection -> SyncMedia -> MediaSyncStatus, updates account", async () => {
  await seedAccount();
  const order: string[] = [];
  mock.on("SyncCollection", (req) => {
    order.push("SyncCollection");
    assert.equal(req.sync_media, false);
    assert.equal(req.auth.hkey, "hk-123");
    assert.equal(req.auth.endpoint, "http://127.0.0.1:8081/t/aHR0cHM6Ly9zeW5jLmFua2l3ZWIubmV0/");
    return { required: "NORMAL_SYNC", hostNumber: 5, serverMessage: "Welcome back!", serverMediaUsn: 3 };
  });
  mock.on("SyncMedia", (req) => {
    order.push("SyncMedia");
    assert.equal(req.hkey, "hk-123");
    return {};
  });
  mock.on("MediaSyncStatus", () => {
    order.push("MediaSyncStatus");
    return { active: false, progress: { checked: "3", added: "1", removed: "0" } };
  });

  const phases: string[] = [];
  const result = await controller.syncNow({
    profileId: "p1",
    client: mock,
    onProgress: (p: any) => phases.push(p.phase),
  });

  assert.equal(result.status, "synced");
  assert.equal(result.fullSync, false);
  assert.equal(result.serverMessage, "Welcome back!");
  assert.equal(result.hostNumber, 5);
  assert.equal(result.media?.synced, true);
  assert.deepEqual(result.media?.progress, { checked: "3", added: "1", removed: "0" });
  assert.deepEqual(order, ["SyncCollection", "SyncMedia", "MediaSyncStatus"]);
  assert.ok(phases.includes("collection"));
  assert.ok(phases.includes("media"));
  assert.equal(phases[phases.length - 1], "done");

  const stored = account.getSyncAccount("p1");
  assert.equal(stored.hostNumber, 5);
  assert.ok(typeof stored.lastSyncAt === "number" && stored.lastSyncAt > 0);
  const state = controller.getSyncRuntimeState();
  assert.equal(state.phase, "done");
  assert.equal(state.syncing, false);
  assert.equal(state.serverMessage, "Welcome back!");
  assert.equal(state.media.checked, "3");
  assert.equal(state.message, "同步完成。");
  assert.equal(state.error, null);
  assert.deepEqual(mock.lifecycle, []);
});

test("SyncCollection NO_CHANGES completes as synced without any full sync RPC", async () => {
  await seedAccount();
  // After a successful normal sync, core reports required=NO_CHANGES even when
  // changes were transferred; do not label it "no changes to sync".
  mock.on("SyncCollection", () => ({ required: "NO_CHANGES", hostNumber: 2 }));
  mock.on("SyncMedia", () => ({}));
  mock.on("MediaSyncStatus", () => ({ active: false }));

  const result = await controller.syncNow({ profileId: "p1", client: mock });
  assert.equal(result.status, "synced");
  assert.equal(result.fullSync, false);
  assert.equal(result.message, "同步完成。");
  assert.equal(controller.getSyncRuntimeState().lastResult.status, "synced");
  assert.equal(controller.getSyncRuntimeState().message, "同步完成。");
  assert.deepEqual(mock.methods(), ["SyncCollection", "SyncMedia", "MediaSyncStatus"]);
  assert.equal(account.getSyncAccount("p1").hostNumber, 2);
});

test("syncMedia=false skips the media RPCs", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "NORMAL_SYNC" }));
  const result = await controller.syncNow({ profileId: "p1", client: mock, syncMedia: false });
  assert.equal(result.status, "synced");
  assert.equal(result.media?.skipped, true);
  assert.deepEqual(mock.methods(), ["SyncCollection"]);
});

test("FULL_SYNC prompts the user; choosing upload downloads nothing and reopens the profile", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "FULL_SYNC", hostNumber: 4, serverMessage: "Full sync needed" }));
  mock.on("FullUploadOrDownload", (req) => {
    assert.equal(req.upload, true);
    assert.equal(req.server_usn, undefined);
    assert.equal(req.auth.hkey, "hk-123");
    return {};
  });
  mock.on("SyncMedia", () => ({}));
  mock.on("MediaSyncStatus", () => ({ active: false }));

  const prompts: any[] = [];
  const result = await controller.syncNow({
    profileId: "p1",
    client: mock,
    mediaPollIntervalMs: 10,
    onFullSyncRequired: (info: any) => {
      prompts.push(info);
      assert.equal(controller.getSyncRuntimeState().phase, "full-choice");
      assert.equal(controller.getSyncRuntimeState().fullSyncRequired, true);
      return "upload";
    },
  });

  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].serverMessage, "Full sync needed");
  assert.equal(result.status, "synced");
  assert.equal(result.fullSync, true);
  assert.equal(result.reopened, true);
  assert.deepEqual(mock.methods(), ["SyncCollection", "FullUploadOrDownload", "SyncMedia", "MediaSyncStatus"]);
  assert.deepEqual(mock.lifecycle, ["close", "open:p1"]);
  assert.equal(account.getSyncAccount("p1").hostNumber, 4);
  assert.ok(account.getSyncAccount("p1").lastSyncAt);
  assert.equal(controller.getSyncRuntimeState().phase, "done");
});

test("FULL_SYNC choosing download calls FullUploadOrDownload(upload=false)", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "FULL_SYNC" }));
  mock.on("FullUploadOrDownload", (req) => {
    assert.equal(req.upload, false);
    return {};
  });
  const result = await controller.syncNow({
    profileId: "p1",
    client: mock,
    syncMedia: false,
    onFullSyncRequired: () => "download",
  });
  assert.equal(result.status, "synced");
  assert.equal(result.fullSync, true);
  assert.equal(result.reopened, true);
  assert.deepEqual(mock.methods(), ["SyncCollection", "FullUploadOrDownload"]);
  assert.deepEqual(mock.lifecycle, ["close", "open:p1"]);
});

test("FULL_DOWNLOAD and FULL_UPLOAD execute without prompting", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "FULL_DOWNLOAD" }));
  mock.on("FullUploadOrDownload", (req) => {
    assert.equal(req.upload, false);
    return {};
  });
  const down = await controller.syncNow({ profileId: "p1", client: mock, syncMedia: false });
  assert.equal(down.status, "synced");
  assert.equal(down.fullSync, true);
  assert.equal(down.reopened, true);
  assert.deepEqual(mock.lifecycle, ["close", "open:p1"]);

  mock.lifecycle = [];
  mock.calls = [];
  mock.on("SyncCollection", () => ({ required: "FULL_UPLOAD" }));
  mock.on("FullUploadOrDownload", (req) => {
    assert.equal(req.upload, true);
    return {};
  });
  const up = await controller.syncNow({ profileId: "p1", client: mock, syncMedia: false });
  assert.equal(up.status, "synced");
  assert.equal(up.fullSync, true);
  assert.deepEqual(mock.lifecycle, ["close", "open:p1"]);
});

test("FULL_UPLOAD can proceed without reopen when reopenAfterFullSync=false", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "FULL_UPLOAD" }));
  mock.on("FullUploadOrDownload", () => ({}));
  const result = await controller.syncNow({
    profileId: "p1",
    client: mock,
    syncMedia: false,
    reopenAfterFullSync: false,
  });
  assert.equal(result.status, "synced");
  assert.equal(result.fullSync, true);
  assert.equal(result.reopened, undefined);
  assert.deepEqual(mock.lifecycle, []);
});

test("FULL_SYNC without a prompt callback returns full-sync-required and can be continued", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "FULL_SYNC", hostNumber: 4, serverMessage: "need full" }));
  mock.on("FullUploadOrDownload", (req) => {
    assert.equal(req.upload, true);
    return {};
  });

  const first = await controller.syncNow({ profileId: "p1", client: mock, syncMedia: false });
  assert.equal(first.status, "full-sync-required");
  assert.equal(first.fullSync, true);
  assert.equal(first.serverMessage, "need full");
  assert.deepEqual(mock.methods(), ["SyncCollection"]);
  const state = controller.getSyncRuntimeState();
  assert.equal(state.phase, "full-choice");
  assert.equal(state.fullSyncRequired, true);
  assert.equal(state.syncing, false);
  assert.equal(state.busy, false);

  const second = await controller.syncNow({
    profileId: "p1",
    client: mock,
    syncMedia: false,
    fullSyncChoice: "upload",
  });
  assert.equal(second.status, "synced");
  assert.equal(second.fullSync, true);
  assert.deepEqual(mock.methods(), ["SyncCollection", "SyncCollection", "FullUploadOrDownload"]);
});

test("FULL_SYNC cancel (prompt choice) returns cancelled without FullUploadOrDownload", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "FULL_SYNC" }));
  const result = await controller.syncNow({
    profileId: "p1",
    client: mock,
    syncMedia: false,
    onFullSyncRequired: () => "cancel",
  });
  assert.equal(result.status, "cancelled");
  assert.deepEqual(mock.methods(), ["SyncCollection"]);
  assert.equal(controller.getSyncRuntimeState().phase, "cancelled");
  assert.equal(controller.getSyncRuntimeState().fullSyncRequired, false);
});

test("auth error during sync clears the stored hkey and asks to log in again", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => {
    throw rpcError("SYNC_AUTH_ERROR", "AuthFailed");
  });
  const result = await controller.syncNow({ profileId: "p1", client: mock });
  assert.equal(result.status, "error");
  assert.equal(result.errorKind, "SYNC_AUTH_ERROR");
  assert.match(result.error ?? "", /登录已过期/);
  assert.equal(account.getSyncAccount("p1"), null);
  assert.equal(result.account, null);
  const state = controller.getSyncRuntimeState();
  assert.equal(state.account, null);
  assert.equal(state.phase, "error");
  assert.equal(state.syncing, false);
  assert.match(state.error ?? "", /登录已过期/);
});

test("network error during sync is reported as unable to connect", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => {
    throw rpcError("NETWORK_ERROR", "connection refused");
  });
  const result = await controller.syncNow({ profileId: "p1", client: mock });
  assert.equal(result.status, "error");
  assert.match(result.error ?? "", /无法连接同步服务器/);
  // Transient network failure keeps the credentials.
  assert.ok(account.getSyncAccount("p1"));
  assert.equal(result.account.username, "alice");
  assert.equal(controller.getSyncRuntimeState().errorKind, "NETWORK_ERROR");
});

test("media sync failure/timeout never fails a successful collection sync", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "NORMAL_SYNC" }));
  mock.on("SyncMedia", () => {
    throw rpcError("NETWORK_ERROR", "connection reset");
  });
  const failed = await controller.syncNow({ profileId: "p1", client: mock });
  assert.equal(failed.status, "synced");
  assert.equal(failed.media?.synced, false);
  assert.match(failed.media?.error ?? "", /无法连接同步服务器/);
  assert.match(failed.message ?? "", /同步完成/);
  assert.ok(account.getSyncAccount("p1").lastSyncAt);
  const state = controller.getSyncRuntimeState();
  assert.equal(state.phase, "done");
  assert.equal(state.lastResult.media.error.includes("无法连接同步服务器"), true);

  // Timeout while MediaSyncStatus keeps reporting active.
  mock.calls = [];
  mock.on("SyncMedia", () => ({}));
  mock.on("MediaSyncStatus", () => ({ active: true, progress: { checked: "9", added: "2", removed: "1" } }));
  mock.on("AbortMediaSync", () => ({}));
  const timedOut = await controller.syncNow({
    profileId: "p1",
    client: mock,
    mediaPollIntervalMs: 10,
    mediaTimeoutMs: 60,
  });
  assert.equal(timedOut.status, "synced");
  assert.equal(timedOut.media?.synced, false);
  assert.match(timedOut.media?.error ?? "", /超时/);
  assert.ok(mock.methods().includes("AbortMediaSync"));
  assert.deepEqual(timedOut.media?.progress, { checked: "9", added: "2", removed: "1" });
});

test("media polling waits until MediaSyncStatus reports inactive and emits progress", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "NORMAL_SYNC" }));
  mock.on("SyncMedia", () => ({}));
  let polls = 0;
  mock.on("MediaSyncStatus", () => {
    polls += 1;
    if (polls === 1) return { active: true, progress: { checked: "1", added: "0", removed: "0" } };
    if (polls === 2) return { active: true, progress: { checked: "5", added: "2", removed: "0" } };
    return { active: false, progress: { checked: "5", added: "2", removed: "1" } };
  });
  const seen: string[] = [];
  const result = await controller.syncNow({
    profileId: "p1",
    client: mock,
    mediaPollIntervalMs: 10,
    onProgress: (p: any) => {
      if (p.media) seen.push(p.media.checked + "/" + p.media.added + "/" + p.media.removed);
    },
  });
  assert.equal(result.media?.synced, true);
  assert.equal(polls, 3);
  assert.deepEqual(seen, ["1/0/0", "5/2/0", "5/2/1"]);
});

test("newEndpoint from SyncCollection is persisted as the new target and used for full sync", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "FULL_DOWNLOAD", newEndpoint: "http://localhost:27701/" }));
  mock.on("FullUploadOrDownload", (req) => {
    assert.equal(req.auth.endpoint, endpoint.buildRelayEndpoint("http://127.0.0.1:8081/", "http://localhost:27701/"));
    return {};
  });
  const result = await controller.syncNow({ profileId: "p1", client: mock, syncMedia: false });
  assert.equal(result.status, "synced");
  const stored = account.getSyncAccount("p1");
  assert.equal(stored.targetUrl, "http://localhost:27701/");
  assert.equal(stored.relayUrl, "http://127.0.0.1:8081/");
  assert.equal(stored.hostNumber, null);
  assert.equal(result.account.targetUrl, "http://localhost:27701/");
});

test("newEndpoint relay URL (shard) updates target and recomputes the relay endpoint", async () => {
  await seedAccount();
  const shardRelay = endpoint.buildRelayEndpoint("http://127.0.0.1:8081/", "https://sync3.ankiweb.net/");
  mock.on("SyncCollection", () => ({ required: "NORMAL_SYNC", newEndpoint: shardRelay }));
  mock.on("SyncMedia", () => ({}));
  mock.on("MediaSyncStatus", () => ({ active: false }));
  await controller.syncNow({ profileId: "p1", client: mock });
  assert.equal(account.getSyncAccount("p1").targetUrl, "https://sync3.ankiweb.net/");
  assert.equal(account.getSyncAuth("p1").endpoint, shardRelay);
});

test("pending SyncCollection can be cancelled with AbortSync and reports cancelled", async () => {
  await seedAccount();
  let rejectCollection: ((err: unknown) => void) | null = null;
  mock.on("SyncCollection", () => {
    return new Promise((_resolve, reject) => {
      rejectCollection = reject;
    });
  });
  mock.on("AbortSync", () => {
    assert.ok(rejectCollection);
    rejectCollection(rpcError("INTERRUPTED", "interrupted"));
    return {};
  });

  const promise = controller.syncNow({ profileId: "p1", client: mock });
  // Wait until SyncCollection has been issued.
  for (let i = 0; i < 50 && mock.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 2));
  assert.equal(controller.getSyncRuntimeState().syncing, true);
  const cancelPromise = controller.cancelSync();
  const result = await promise;
  await cancelPromise;
  assert.equal(result.status, "cancelled");
  assert.equal(result.error, undefined);
  assert.ok(mock.methods().includes("AbortSync"));
  const state = controller.getSyncRuntimeState();
  assert.equal(state.phase, "cancelled");
  assert.equal(state.syncing, false);
  // Collection sync was aborted: no timestamp is recorded for the aborted run.
  const stored = account.getSyncAccount("p1");
  assert.equal(stored.lastSyncAt, null);
  assert.ok(stored.hkey, "credentials are kept on cancel");
});

test("cancel during the full-sync prompt resolves the prompt and never calls FullUploadOrDownload", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "FULL_SYNC" }));
  let promptResolved: (choice: any) => void = () => {};
  const promise = controller.syncNow({
    profileId: "p1",
    client: mock,
    syncMedia: false,
    onFullSyncRequired: () =>
      new Promise((resolve) => {
        promptResolved = resolve;
      }),
  });
  for (let i = 0; i < 100 && controller.getSyncRuntimeState().phase !== "full-choice"; i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal(controller.getSyncRuntimeState().phase, "full-choice");
  await controller.cancelSync();
  promptResolved("upload"); // late resolution must not resurrect the sync
  const result = await promise;
  assert.equal(result.status, "cancelled");
  assert.deepEqual(mock.methods(), ["SyncCollection"]);
  assert.equal(controller.getSyncRuntimeState().phase, "cancelled");
});

test("cancel during numeric media polling aborts media but keeps the collection sync successful", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "NORMAL_SYNC" }));
  mock.on("SyncMedia", () => ({}));
  let statusCalls = 0;
  mock.on("MediaSyncStatus", () => {
    statusCalls += 1;
    return { active: true, progress: { checked: "1", added: "0", removed: "0" } };
  });
  mock.on("AbortMediaSync", () => ({}));

  const promise = controller.syncNow({ profileId: "p1", client: mock, mediaPollIntervalMs: 20, mediaTimeoutMs: 5000 });
  for (let i = 0; i < 100 && statusCalls === 0; i++) await new Promise((r) => setTimeout(r, 2));
  await controller.cancelSync();
  const result = await promise;
  assert.equal(result.status, "synced");
  assert.equal(result.fullSync, false);
  assert.equal(result.media?.cancelled, true);
  assert.match(result.media?.error ?? "", /已中止/);
  assert.ok(mock.methods().includes("AbortMediaSync"));
  assert.ok(account.getSyncAccount("p1").lastSyncAt);
  assert.equal(controller.getSyncRuntimeState().phase, "done");
});

test("concurrent syncNow/login calls are rejected while a sync is running", async () => {
  await seedAccount();
  let release: (value: unknown) => void = () => {};
  mock.on("SyncCollection", () => new Promise((resolve) => (release = resolve)));
  mock.on("SyncMedia", () => ({}));
  mock.on("MediaSyncStatus", () => ({ active: false }));
  const first = controller.syncNow({ profileId: "p1", client: mock });
  for (let i = 0; i < 50 && mock.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 2));
  const second = await controller.syncNow({ profileId: "p1", client: mock });
  assert.equal(second.status, "error");
  assert.equal(second.errorKind, "BUSY");
  const loginAttempt = await controller.login({ username: "a", password: "b", profileId: "p1", client: mock });
  assert.equal(loginAttempt.ok, false);
  assert.equal(loginAttempt.errorKind, "BUSY");
  release({ required: "NORMAL_SYNC" });
  const firstResult = await first;
  assert.equal(firstResult.status, "synced");
});

test("syncNow without an account or profile reports NOT_LOGGED_IN / NO_PROFILE", async () => {
  const notLoggedIn = await controller.syncNow({ profileId: "p1", client: mock });
  assert.equal(notLoggedIn.status, "error");
  assert.equal(notLoggedIn.errorKind, "NOT_LOGGED_IN");
  assert.match(notLoggedIn.error ?? "", /尚未登录/);

  mock.profileId = null;
  const noProfile = await controller.syncNow({ profileId: undefined, client: mock });
  assert.equal(noProfile.status, "error");
  assert.equal(noProfile.errorKind, "NO_PROFILE");
});

test("cancelled flag on a completed collection skips media but still records success", async () => {
  await seedAccount();
  let resolveCollection: (value: unknown) => void = () => {};
  mock.on("SyncCollection", () => new Promise((resolve) => (resolveCollection = resolve)));
  mock.on("AbortSync", () => ({}));
  const promise = controller.syncNow({ profileId: "p1", client: mock });
  for (let i = 0; i < 50 && mock.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 2));
  // User clicks cancel, but the collection RPC has already completed on the server.
  const cancelPromise = controller.cancelSync();
  resolveCollection({ required: "NORMAL_SYNC", hostNumber: 8 });
  const result = await promise;
  await cancelPromise;
  assert.equal(result.status, "synced");
  assert.equal(result.media?.skipped, true);
  assert.deepEqual(mock.methods().filter((m) => m === "SyncMedia"), []);
  assert.ok(account.getSyncAccount("p1").lastSyncAt);
});

/* ========================================================================== */
/* afterFullSync / checkSyncStatus / toolbar                                   */
/* ========================================================================== */

test("afterFullSync closes and reopens the profile; skips when another profile is open", async () => {
  await seedAccount();
  await controller.afterFullSync("p1", mock);
  assert.deepEqual(mock.lifecycle, ["close", "open:p1"]);
  assert.equal(mock.profileId, "p1");

  mock.lifecycle = [];
  mock.profileId = "p2";
  await controller.afterFullSync("p1", mock);
  assert.deepEqual(mock.lifecycle, []);
  assert.equal(mock.profileId, "p2");
});

test("afterFullSync still reopens when closeProfile fails", async () => {
  await seedAccount();
  mock.closeProfile = async () => {
    mock.lifecycle.push("close-error");
    throw new Error("close failed");
  };
  await controller.afterFullSync("p1", mock);
  assert.deepEqual(mock.lifecycle, ["close-error", "open:p1"]);
});

test("checkSyncStatus returns required and persists newEndpoint", async () => {
  await seedAccount();
  mock.on("SyncStatus", (req) => {
    assert.equal(req.hkey, "hk-123");
    return { required: "NORMAL_SYNC" };
  });
  const ok = await controller.checkSyncStatus({ profileId: "p1", client: mock });
  assert.equal(ok.ok, true);
  assert.equal(ok.required, "NORMAL_SYNC");

  mock.on("SyncStatus", () => ({ required: "FULL_SYNC", newEndpoint: "https://sync4.ankiweb.net/" }));
  const full = await controller.checkSyncStatus({ profileId: "p1", client: mock });
  assert.equal(full.required, "FULL_SYNC");
  assert.equal(account.getSyncAccount("p1").targetUrl, "https://sync4.ankiweb.net/");

  mock.on("SyncStatus", () => {
    throw rpcError("SYNC_AUTH_ERROR", "AuthFailed");
  });
  const bad = await controller.checkSyncStatus({ profileId: "p1", client: mock });
  assert.equal(bad.ok, false);
  assert.equal(account.getSyncAccount("p1"), null);
});

test("getToolbarSyncState reflects account, syncing, error and full-sync states", async () => {
  assert.equal(controller.getToolbarSyncState("p1").status, "idle");
  await seedAccount();
  assert.deepEqual(controller.getToolbarSyncState("p1"), { status: "idle", account: "alice" });

  let release: (value: unknown) => void = () => {};
  mock.on("SyncCollection", () => new Promise((resolve) => (release = resolve)));
  mock.on("SyncMedia", () => ({}));
  mock.on("MediaSyncStatus", () => ({ active: false }));
  const promise = controller.syncNow({ profileId: "p1", client: mock });
  for (let i = 0; i < 50 && mock.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 2));
  assert.equal(controller.getToolbarSyncState("p1").status, "syncing");
  assert.equal(controller.getToolbarSyncState("p1").account, "alice");
  release({ required: "NORMAL_SYNC" });
  await promise;
  assert.equal(controller.getToolbarSyncState("p1").status, "idle");

  mock.on("SyncCollection", () => ({ required: "FULL_SYNC" }));
  mock.on("FullUploadOrDownload", () => ({}));
  mock.calls = [];
  mock.on("SyncMedia", () => ({}));
  mock.on("MediaSyncStatus", () => ({ active: false }));
  const full = await controller.syncNow({ profileId: "p1", client: mock, onFullSyncRequired: () => "download" });
  assert.equal(full.status, "synced");

  mock.on("SyncCollection", () => {
    throw rpcError("NETWORK_ERROR", "offline");
  });
  await controller.syncNow({ profileId: "p1", client: mock });
  const err = controller.getToolbarSyncState("p1");
  assert.equal(err.status, "error");
  assert.match(err.message ?? "", /无法连接同步服务器/);
});

/* ========================================================================== */
/* Global sync action / overlay / auto sync / media log / preferences           */
/* ========================================================================== */

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.ok(predicate(), "condition not met in time");
}

async function waitForMediaIdle(timeoutMs = 2000): Promise<void> {
  await waitFor(() => !controller.getSyncRuntimeState().mediaSyncing, timeoutMs);
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function primeNormalSync(): void {
  mock.on("SyncCollection", () => ({ required: "NORMAL_SYNC", hostNumber: 2 }));
  mock.on("SyncMedia", () => ({}));
  mock.on("MediaSyncStatus", () => ({ active: false }));
  mock.on("FullUploadOrDownload", () => ({}));
}

test("sync preferences persist to localStorage and notify subscribers", () => {
  storage.clear();
  prefs.refreshSyncPrefs();
  assert.deepEqual(prefs.getSyncPrefs(), { autoOnOpen: true, autoOnClose: true, syncMedia: true });
  // getSyncPrefs() must return a stable (frozen) snapshot for useSyncExternalStore.
  assert.equal(prefs.getSyncPrefs(), prefs.getSyncPrefs());
  assert.ok(Object.isFrozen(prefs.getSyncPrefs()));
  const before = prefs.getSyncPrefs();
  prefs.setSyncPrefs({ autoOnOpen: false });
  assert.notEqual(prefs.getSyncPrefs(), before, "snapshot reference changes on update");
  assert.deepEqual(prefs.getSyncPrefs(), { autoOnOpen: false, autoOnClose: true, syncMedia: true });
  prefs.setSyncPrefs({ autoOnOpen: true });
  assert.deepEqual(prefs.getAutoSyncPrefs(), { autoOnOpen: true, autoOnClose: true });
  let calls = 0;
  const unsub = prefs.subscribeSyncPrefs(() => {
    calls += 1;
  });
  assert.deepEqual(prefs.setAutoSyncPrefs({ autoOnOpen: false }), { autoOnOpen: false, autoOnClose: true });
  assert.equal(storage.getItem("ankiweb-ng.sync.autoOnOpen"), "0");
  assert.equal(storage.getItem("ankiweb-ng.sync.autoOnClose"), null);
  assert.deepEqual(prefs.getAutoSyncPrefs(), { autoOnOpen: false, autoOnClose: true });
  assert.deepEqual(prefs.setAutoSyncPrefs({ autoOnClose: false }), { autoOnOpen: false, autoOnClose: false });
  assert.equal(storage.getItem("ankiweb-ng.sync.autoOnClose"), "0");
  assert.deepEqual(prefs.setSyncPrefs({ syncMedia: false }), {
    autoOnOpen: false,
    autoOnClose: false,
    syncMedia: false,
  });
  assert.equal(storage.getItem("ankiweb-ng.sync.syncMedia"), "0");
  assert.equal(calls, 3);
  unsub();
  assert.equal(prefs.getSyncPrefs().autoOnOpen, false);
});

test("syncAction without an account opens the login overlay and syncs after login", async () => {
  mock.on("SyncLogin", () => ({ hkey: "hk-new" }));
  primeNormalSync();
  const events: any[] = [];
  const unsub = controller.subscribeSyncEvents((e: any) => events.push(e));
  const result = await controller.syncAction({ client: mock, profileId: "p1" });
  unsub();
  assert.equal(result, null);
  assert.equal(overlay.getSyncOverlayState().kind, "login");
  assert.equal(mock.calls.length, 0);
  assert.equal(events.length, 0);

  const login = await controller.login({ username: "alice", password: "pw", client: mock, profileId: "p1" });
  assert.equal(login.ok, true);
  assert.ok(account.getSyncAccount("p1"));
  const events2: any[] = [];
  const unsub2 = controller.subscribeSyncEvents((e: any) => events2.push(e));
  await controller.handleLoginOverlaySuccess();
  await waitForMediaIdle();
  unsub2();
  assert.equal(overlay.getSyncOverlayState().kind, "none");
  assert.deepEqual(
    mock.methods().filter((m: string) => ["SyncCollection", "SyncMedia", "MediaSyncStatus"].includes(m)),
    ["SyncCollection", "SyncMedia", "MediaSyncStatus"],
  );
  assert.equal(controller.getSyncRuntimeState().phase, "done");
  assert.deepEqual(
    events2.map((e) => e.type + ":" + e.source),
    ["started:toolbar", "synced:toolbar"],
  );
  assert.equal(events2[1].result.status, "synced");

  // Dismissing the login overlay without logging in leaves everything untouched.
  controller.logout("p1");
  mock.calls = [];
  await controller.syncAction({ client: mock, profileId: "p1" });
  assert.equal(overlay.getSyncOverlayState().kind, "login");
  controller.dismissSyncOverlay();
  assert.equal(overlay.getSyncOverlayState().kind, "none");
  assert.equal(mock.calls.length, 0);
});

test("syncAction with an account starts in the background, shows server messages and emits events", async () => {
  await seedAccount();
  primeNormalSync();
  mock.on("SyncCollection", () => ({
    required: "NORMAL_SYNC",
    serverMessage: "<b>Hello</b> <script>alert(1)</script>",
  }));
  const events: any[] = [];
  const unsub = controller.subscribeSyncEvents((e: any) => events.push(e));
  const result = await controller.syncAction({ client: mock, profileId: "p1" });
  unsub();
  assert.equal(result?.status, "synced");
  assert.equal(overlay.getSyncOverlayState().kind, "server-message");
  assert.match(overlay.getSyncOverlayState().message, /<b>Hello<\/b>/);
  assert.deepEqual(
    events.map((e) => e.type),
    ["started", "synced"],
  );
  assert.equal(controller.getSyncRuntimeState().serverMessage, "<b>Hello</b> <script>alert(1)</script>");
  assert.equal(controller.getSyncRuntimeState().phase, "done");
  // A populated dialog does not additionally open the message dialog.
  controller.dismissSyncOverlay();
  assert.equal(overlay.getSyncOverlayState().kind, "none");
  await waitForMediaIdle();
});

test("syncAction FULL_SYNC shows the conflict overlay and resolves upload / cancel", async () => {
  await seedAccount();
  mock.on("FullUploadOrDownload", () => ({}));
  mock.on("SyncMedia", () => ({}));
  mock.on("MediaSyncStatus", () => ({ active: false }));
  mock.on("SyncCollection", () => ({ required: "FULL_SYNC", serverMessage: "remote says hi" }));
  const p = controller.syncAction({ client: mock, profileId: "p1" });
  await waitFor(() => overlay.getSyncOverlayState().kind === "full-choice");
  const st = overlay.getSyncOverlayState();
  assert.equal(st.kind, "full-choice");
  assert.equal(st.targetUrl, "https://sync.ankiweb.net/");
  assert.equal(st.serverMessage, "remote says hi");
  assert.equal(controller.getSyncRuntimeState().fullSyncPrompt, "conflict");
  assert.equal(controller.getSyncRuntimeState().phase, "full-choice");
  assert.equal(controller.getToolbarSyncState("p1").status, "syncing");
  controller.resolveFullSyncChoice("upload");
  const result = await p;
  await waitForMediaIdle();
  assert.equal(result?.status, "synced");
  assert.equal(overlay.getSyncOverlayState().kind, "none");
  const full = mock.calls.find((c: any) => c.method === "FullUploadOrDownload");
  assert.equal(full?.request.upload, true);
  assert.equal(controller.getSyncRuntimeState().fullSyncChoice, "upload");
  assert.equal(controller.getSyncRuntimeState().fullSyncPrompt, null);
  assert.equal(controller.getSyncRuntimeState().phase, "done");

  // Cancel path: no FullUploadOrDownload, no profile reopen.
  mock.calls = [];
  mock.lifecycle = [];
  mock.on("SyncCollection", () => ({ required: "FULL_SYNC" }));
  const p2 = controller.syncAction({ client: mock, profileId: "p1" });
  await waitFor(() => overlay.getSyncOverlayState().kind === "full-choice");
  controller.resolveFullSyncChoice("cancel");
  const r2 = await p2;
  assert.equal(r2?.status, "cancelled");
  assert.ok(!mock.methods().includes("FullUploadOrDownload"));
  assert.equal(mock.lifecycle.length, 0);
  assert.equal(controller.getSyncRuntimeState().fullSyncChoice, "cancel");
  assert.equal(controller.getSyncRuntimeState().phase, "cancelled");

  // Esc / close on the conflict overlay resolves as cancel.
  mock.calls = [];
  mock.on("SyncCollection", () => ({ required: "FULL_SYNC" }));
  const p3 = controller.syncAction({ client: mock, profileId: "p1" });
  await waitFor(() => overlay.getSyncOverlayState().kind === "full-choice");
  controller.dismissSyncOverlay();
  assert.equal((await p3)?.status, "cancelled");
  assert.equal(overlay.getSyncOverlayState().kind, "none");
  assert.ok(!mock.calls.some((c: any) => c.method === "FullUploadOrDownload"));
});

test("FULL_DOWNLOAD / FULL_UPLOAD confirmations via the overlay", async () => {
  await seedAccount();
  mock.on("FullUploadOrDownload", () => ({}));
  mock.on("SyncMedia", () => ({}));
  mock.on("MediaSyncStatus", () => ({ active: false }));

  // Download: confirm -> FullUploadOrDownload(upload=false)
  mock.on("SyncCollection", () => ({ required: "FULL_DOWNLOAD" }));
  const p = controller.syncAction({ client: mock, profileId: "p1" });
  await waitFor(() => overlay.getSyncOverlayState().kind === "full-confirm");
  let st = overlay.getSyncOverlayState();
  assert.equal(st.kind, "full-confirm");
  assert.equal(st.mode, "download");
  assert.equal(st.targetUrl, "https://sync.ankiweb.net/");
  assert.equal(controller.getSyncRuntimeState().fullSyncPrompt, "confirm-download");
  assert.ok(!mock.methods().includes("FullUploadOrDownload"));
  controller.resolveFullSyncConfirm(true);
  assert.equal((await p)?.status, "synced");
  await waitForMediaIdle();
  assert.equal(mock.calls.find((c: any) => c.method === "FullUploadOrDownload")?.request.upload, false);
  assert.equal(controller.getSyncRuntimeState().fullSyncChoice, "download");
  assert.deepEqual(mock.lifecycle, ["close", "open:p1"]);

  // Upload: decline via Esc -> cancel, no full RPC, no lifecycle changes
  mock.calls = [];
  mock.lifecycle = [];
  mock.on("SyncCollection", () => ({ required: "FULL_UPLOAD" }));
  const p2 = controller.syncAction({ client: mock, profileId: "p1" });
  await waitFor(() => overlay.getSyncOverlayState().kind === "full-confirm");
  st = overlay.getSyncOverlayState();
  assert.equal(st.kind === "full-confirm" && st.mode, "upload");
  controller.dismissSyncOverlay();
  const r2 = await p2;
  assert.equal(r2?.status, "cancelled");
  assert.equal(overlay.getSyncOverlayState().kind, "none");
  assert.ok(!mock.methods().includes("FullUploadOrDownload"));
  assert.equal(mock.lifecycle.length, 0);
  assert.equal(controller.getSyncRuntimeState().fullSyncChoice, "cancel");

  // Upload: confirm -> FullUploadOrDownload(upload=true)
  mock.calls = [];
  mock.on("SyncCollection", () => ({ required: "FULL_UPLOAD" }));
  const p3 = controller.syncAction({ client: mock, profileId: "p1" });
  await waitFor(() => overlay.getSyncOverlayState().kind === "full-confirm");
  controller.resolveFullSyncConfirm(true);
  assert.equal((await p3)?.status, "synced");
  await waitForMediaIdle();
  assert.equal(mock.calls.find((c: any) => c.method === "FullUploadOrDownload")?.request.upload, true);
});

test("cancelSync while a confirmation prompt is open resolves it as no", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "FULL_DOWNLOAD" }));
  mock.on("FullUploadOrDownload", () => ({}));
  const p = controller.syncAction({ client: mock, profileId: "p1" });
  await waitFor(() => overlay.getSyncOverlayState().kind === "full-confirm");
  await controller.cancelSync();
  const result = await p;
  assert.equal(result?.status, "cancelled");
  assert.equal(overlay.getSyncOverlayState().kind, "none");
  assert.ok(!mock.methods().includes("FullUploadOrDownload"));
  assert.equal(controller.getSyncRuntimeState().fullSyncPrompt, null);
});

test("auth error during syncAction opens the login overlay; auto sync stays quiet", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => {
    throw rpcError("SYNC_AUTH_ERROR", "AuthFailed");
  });
  const result = await controller.syncAction({ client: mock, profileId: "p1" });
  assert.equal(result?.status, "error");
  assert.equal(result?.auth, true);
  assert.equal(account.getSyncAccount("p1"), null);
  assert.equal(overlay.getSyncOverlayState().kind, "login");
  assert.equal(overlay.getSyncOverlayState().reason, "auth-expired");
  assert.match(controller.getSyncRuntimeState().error ?? "", /登录已过期/);
  controller.dismissSyncOverlay();
  assert.equal(overlay.getSyncOverlayState().kind, "none");

  // Auto sync never pops the login dialog.
  await seedAccount();
  const auto = await controller.syncAction({ client: mock, profileId: "p1", source: "auto" });
  assert.equal(auto?.status, "error");
  assert.equal(overlay.getSyncOverlayState().kind, "none");
  assert.equal(account.getSyncAccount("p1"), null);
});

test("autoSyncOnOpen respects prefs and runs at most once; autoSyncOnClose cancels prompts silently", async () => {
  await seedAccount();
  primeNormalSync();
  prefs.setAutoSyncPrefs({ autoOnOpen: false });
  await controller.autoSyncOnOpen({ client: mock, profileId: "p1" });
  assert.equal(mock.calls.length, 0);

  prefs.setAutoSyncPrefs({ autoOnOpen: true });
  await controller.autoSyncOnOpen({ client: mock, profileId: "p1", force: true });
  assert.ok(mock.methods().includes("SyncCollection"));
  assert.equal(controller.getSyncRuntimeState().phase, "done");
  await waitForMediaIdle();
  const count = mock.calls.length;
  await controller.autoSyncOnOpen({ client: mock, profileId: "p1" });
  assert.equal(mock.calls.length, count);

  // auto sync obeys the syncMedia preference
  prefs.setSyncPrefs({ syncMedia: false });
  mock.calls = [];
  await controller.autoSyncOnOpen({ client: mock, profileId: "p1", force: true });
  assert.ok(mock.methods().includes("SyncCollection"));
  assert.ok(!mock.methods().includes("SyncMedia"));

  // autoSyncOnClose: pref off -> nothing
  prefs.setSyncPrefs({ autoOnClose: false, syncMedia: true });
  mock.calls = [];
  await controller.autoSyncOnClose({ client: mock, profileId: "p1" });
  assert.equal(mock.calls.length, 0);

  // pref on -> normal sync
  prefs.setSyncPrefs({ autoOnClose: true });
  mock.calls = [];
  mock.on("SyncCollection", () => ({ required: "NORMAL_SYNC" }));
  await controller.autoSyncOnClose({ client: mock, profileId: "p1" });
  assert.ok(mock.methods().includes("SyncCollection"));

  // FULL_SYNC on close: cancelled silently, no overlay, no full RPC
  mock.calls = [];
  mock.on("SyncCollection", () => ({ required: "FULL_SYNC" }));
  await controller.autoSyncOnClose({ client: mock, profileId: "p1" });
  assert.ok(!mock.methods().includes("FullUploadOrDownload"));
  assert.equal(overlay.getSyncOverlayState().kind, "none");
  assert.equal(controller.getSyncRuntimeState().phase, "cancelled");
});

test("media sync fills the media log and progress; openMediaLog / closeMediaLog toggle the overlay", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "NORMAL_SYNC" }));
  mock.on("SyncMedia", () => ({}));
  mock.on("MediaSyncStatus", () => ({
    active: false,
    progress: { checked: "已检查：3", added: "已新增：1↑ 0↓", removed: "已删除：0↑ 1↓" },
  }));
  const seen: any[] = [];
  const result = await controller.syncNow({
    profileId: "p1",
    client: mock,
    onProgress: (p: any) => seen.push(p),
  });
  assert.equal(result.status, "synced");
  const rt = controller.getSyncRuntimeState();
  assert.equal(rt.phase, "done");
  assert.equal(rt.progress, null);
  assert.equal(rt.mediaLog.length, 3);
  assert.equal(rt.mediaLog[0].text, "媒体同步开始…");
  assert.equal(rt.mediaLog[1].text, "已新增：1↑ 0↓；已删除：0↑ 1↓；已检查：3");
  assert.equal(rt.mediaLog[2].text, "媒体同步完成。");
  for (const entry of rt.mediaLog) assert.match(entry.time, /^\d{2}:\d{2}:\d{2}$/);
  assert.ok(seen.some((p) => p.phase === "media" && p.media && p.media.checked === "已检查：3"));

  controller.openMediaLog();
  assert.equal(overlay.getSyncOverlayState().kind, "media-log");
  controller.dismissSyncOverlay();
  assert.equal(overlay.getSyncOverlayState().kind, "none");
  controller.openMediaLog();
  controller.closeMediaLog();
  assert.equal(overlay.getSyncOverlayState().kind, "none");
});

test("background media sync: collection completes first, media continues in background, second click opens the media log", async () => {
  await seedAccount();
  mock.on("SyncCollection", () => ({ required: "NORMAL_SYNC", hostNumber: 2 }));
  let releaseMedia: (() => void) | null = null;
  mock.on("SyncMedia", () => new Promise((resolve) => {
    releaseMedia = () => resolve({});
  }));
  mock.on("MediaSyncStatus", () => ({ active: false, progress: { checked: "2", added: "1", removed: "0" } }));
  const events: any[] = [];
  const unsub = controller.subscribeSyncEvents((e: any) => events.push(e));
  const result = await controller.syncAction({ client: mock, profileId: "p1" });
  unsub();
  assert.equal(result?.status, "synced");
  assert.equal(result?.message, "同步完成。");
  assert.deepEqual(result?.media, { synced: false, background: true });
  assert.deepEqual(events.map((e) => e.type), ["started", "synced"]);
  const running = controller.getSyncRuntimeState();
  assert.equal(running.phase, "done");
  assert.equal(running.syncing, false);
  assert.equal(running.mediaSyncing, true);
  assert.equal(running.lastResult.message, "同步完成。");
  assert.equal(controller.getToolbarSyncState("p1").status, "syncing");
  assert.deepEqual(mock.methods(), ["SyncCollection", "SyncMedia"]);

  // While background media is running, a second Sync click opens the media
  // log instead of starting another sync run (desktop MediaSyncer semantics).
  assert.equal(await controller.syncAction({ client: mock, profileId: "p1" }), null);
  assert.equal(overlay.getSyncOverlayState().kind, "media-log");
  controller.dismissSyncOverlay();
  assert.equal(mock.methods().filter((m: string) => m === "SyncCollection").length, 1);

  releaseMedia!();
  await waitForMediaIdle();
  const done = controller.getSyncRuntimeState();
  assert.equal(done.mediaSyncing, false);
  assert.equal(done.phase, "done");
  assert.equal(done.lastResult.media?.synced, true);
  assert.equal(done.lastResult.media?.background, true);
  assert.deepEqual(done.lastResult.media?.progress, { checked: "2", added: "1", removed: "0" });
  assert.equal(done.media.checked, "2");
  assert.ok(done.mediaLog.some((e: any) => e.text === "媒体同步完成。"));
  assert.equal(controller.getToolbarSyncState("p1").status, "idle");
});

test("syncAction uses the syncMedia preference; syncNow without confirm handlers still executes FULL_DOWNLOAD", async () => {
  await seedAccount();
  primeNormalSync();
  prefs.setSyncPrefs({ syncMedia: false });
  const result = await controller.syncAction({ client: mock, profileId: "p1" });
  assert.equal(result?.status, "synced");
  assert.ok(mock.methods().includes("SyncCollection"));
  assert.ok(!mock.methods().includes("SyncMedia"));

  // Manual dialog path (no confirmation handlers) keeps direct execution.
  mock.calls = [];
  mock.on("SyncCollection", () => ({ required: "FULL_DOWNLOAD" }));
  const r2 = await controller.syncNow({ profileId: "p1", client: mock });
  assert.equal(r2.status, "synced");
  assert.equal(mock.calls.find((c: any) => c.method === "FullUploadOrDownload")?.request.upload, false);
  assert.equal(overlay.getSyncOverlayState().kind, "none");
});

/* ========================================================================== */
/* Relay reachability preflight (distinguish relay/Cloudflare failures from auth) */
/* ========================================================================== */

function jsonFetch(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return async (_url: string, _init?: RequestInit): Promise<Response> =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
}

test("relay preflight: raw-IP 502 JSON blocks login and reports unreachable (not auth)", async () => {
  mock.calls = [];
  let probeUrl = "";
  const preflightFetch = (async (url: string) => {
    probeUrl = String(url);
    return new Response(
      JSON.stringify({
        error: "raw-ip-unsupported",
        code: "raw-ip-unsupported",
        detail: "Cloudflare Workers cannot fetch bare IP addresses",
        hint: "use an HTTPS domain or relay",
      }),
      { status: 502, headers: { "content-type": "application/json", "x-anki-relay-error": "raw-ip-unsupported" } },
    );
  }) as unknown as typeof fetch;
  const res = await controller.login({
    username: "alice",
    password: "correct-password",
    relayUrl: "http://relay.test/",
    targetUrl: "http://47.1.2.3:8080/",
    profileId: "p1",
    client: mock,
    preflightFetch,
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorKind, "RELAY_UNREACHABLE");
  assert.match(res.error ?? "", /转发服务器无法访问同步服务器/);
  assert.ok(!/用户名或密码错误/.test(res.error ?? ""), "must not report wrong password");
  assert.match(res.errorDetail ?? "", /Cloudflare Workers/);
  assert.match(res.errorDetail ?? "", /HTTPS 域名/);
  assert.match(res.errorDetail ?? "", /use an HTTPS domain or relay/);
  assert.equal(res.account, undefined);
  assert.equal(mock.calls.length, 0, "SyncLogin must not be called");
  assert.equal(account.getSyncAccount("p1"), null, "no account stored");
  assert.equal(probeUrl, "http://relay.test/t/" + endpoint.base64UrlEncode("http://47.1.2.3:8080") + "/health");
  const rt = controller.getSyncRuntimeState();
  assert.equal(rt.phase, "error");
  assert.equal(rt.errorKind, "RELAY_UNREACHABLE");
  assert.equal(rt.account, null);
  assert.equal(rt.errorKind === "SYNC_AUTH_ERROR", false);
});

test("relay preflight: edge / upstream / legacy 403 / config errors map to friendly relay titles", async () => {
  const cases: Array<{ name: string; fetch: typeof fetch; status: number; title: RegExp; detail: RegExp }> = [
    {
      name: "upstream-unreachable 502 JSON (new relay)",
      fetch: jsonFetch({ error: "upstream connection failed", code: "upstream-unreachable", detail: "Connection refused" }, 502) as unknown as typeof fetch,
      status: 502,
      title: /转发服务器无法访问同步服务器/,
      detail: /无法连接到目标同步服务器.*Connection refused/,
    },
    {
      name: "upstream-unreachable 503 JSON without header",
      fetch: jsonFetch({ error: "upstream connection failed", code: "upstream-unreachable", hint: "check the server address" }, 503) as unknown as typeof fetch,
      status: 503,
      title: /转发服务器无法访问同步服务器/,
      detail: /check the server address/,
    },
    {
      name: "cloudflare-edge-error 502",
      fetch: jsonFetch({ error: "cloudflare-edge-error", code: "cloudflare-edge-error" }, 502) as unknown as typeof fetch,
      status: 502,
      title: /转发服务器无法访问同步服务器/,
      detail: /Cloudflare 边缘节点返回错误/,
    },
    {
      name: "legacy worker 403 text 'error code: 1003'",
      fetch: jsonFetch("error code: 1003", 403, { "content-type": "text/plain" }) as unknown as typeof fetch,
      status: 403,
      title: /转发服务器无法访问同步服务器/,
      detail: /裸 IP 地址或非标准端口（1003）/,
    },
    {
      name: "current worker 502 with CF detail 'error code: 1003'",
      fetch: jsonFetch({ error: "upstream connection failed", detail: "error code: 1003" }, 502) as unknown as typeof fetch,
      status: 502,
      title: /转发服务器无法访问同步服务器/,
      detail: /裸 IP 地址或非标准端口（1003）/,
    },
    {
      name: "old worker 504 upstream timeout",
      fetch: jsonFetch({ error: "upstream timeout" }, 504) as unknown as typeof fetch,
      status: 504,
      title: /连接到同步服务器超时/,
      detail: /等待目标同步服务器响应超时/,
    },
    {
      name: "relay config 403 JSON target not allowed",
      fetch: jsonFetch({ error: "target host is not in RELAY_ALLOWED_HOSTS", host: "example.test" }, 403) as unknown as typeof fetch,
      status: 403,
      title: /转发服务器配置错误/,
      detail: /RELAY_ALLOWED_HOSTS/,
    },
    {
      name: "Cloudflare edge status 520 (no JSON)",
      fetch: jsonFetch("<html>error 520</html>", 520, { "content-type": "text/html" }) as unknown as typeof fetch,
      status: 520,
      title: /转发服务器无法访问同步服务器/,
      detail: /Cloudflare 边缘节点返回错误（HTTP 520）/,
    },
  ];
  for (const c of cases) {
    mock.calls = [];
    const res = await controller.login({
      username: "alice",
      password: "correct-password",
      relayUrl: "http://relay.test/",
      targetUrl: "https://sync.example.test/",
      profileId: "p1",
      client: mock,
      preflightFetch: c.fetch,
    });
    assert.equal(res.ok, false, c.name + ": login fails");
    assert.equal(res.errorKind, "RELAY_UNREACHABLE", c.name + ": kind");
    assert.match(res.error ?? "", c.title, c.name + ": title");
    assert.match(res.errorDetail ?? "", c.detail, c.name + ": detail");
    assert.ok(!/用户名或密码错误/.test(res.error ?? ""), c.name + ": not an auth error");
    assert.equal(mock.calls.length, 0, c.name + ": SyncLogin not called");
    assert.equal(account.getSyncAccount("p1"), null, c.name + ": no account stored");
  }
});

test("relay preflight: ordinary probe responses proceed; SyncLogin 403 remains an auth error", async () => {
  // 200 + core auth error -> still '用户名或密码错误'
  mock.calls = [];
  mock.on("SyncLogin", () => {
    throw rpcError("SYNC_AUTH_ERROR", "Incorrect password");
  });
  const a = await controller.login({
    username: "alice",
    password: "wrong",
    relayUrl: "http://relay.test/",
    targetUrl: "https://sync.ankiweb.net/",
    profileId: "p1",
    client: mock,
    preflightFetch: jsonFetch({ ok: true }, 200) as unknown as typeof fetch,
  });
  assert.equal(a.ok, false);
  assert.equal(a.errorKind, "SYNC_AUTH_ERROR");
  assert.match(a.error ?? "", /用户名或密码错误/);
  assert.ok(mock.calls.some((c) => c.method === "SyncLogin"), "SyncLogin called after successful probe");

  // 404 /health (real AnkiWeb) -> proceed; auth error still auth
  mock.calls = [];
  const b = await controller.login({
    username: "alice",
    password: "wrong",
    relayUrl: "http://relay.test/",
    targetUrl: "https://sync.ankiweb.net/",
    profileId: "p1",
    client: mock,
    preflightFetch: jsonFetch("not found", 404, { "content-type": "text/plain" }) as unknown as typeof fetch,
  });
  assert.equal(b.errorKind, "SYNC_AUTH_ERROR");
  assert.ok(mock.calls.some((c) => c.method === "SyncLogin"));

  // 403 plain "forbidden" without CF error-code (target's own response) -> proceed
  mock.calls = [];
  mock.on("SyncLogin", () => ({ hkey: "hk-ok" }));
  const c = await controller.login({
    username: "alice",
    password: "secret",
    relayUrl: "http://relay.test/",
    targetUrl: "https://sync.ankiweb.net/",
    profileId: "p1",
    client: mock,
    preflightFetch: jsonFetch("forbidden", 403, { "content-type": "text/plain" }) as unknown as typeof fetch,
  });
  assert.equal(c.ok, true, "probe 403 without relay markers must not block login");
  assert.equal(account.getSyncAccount("p1")?.hkey, "hk-ok");
  controller.logout("p1");

  // Probe network/CORS failure (TypeError) -> fall back to SyncLogin
  mock.calls = [];
  mock.on("SyncLogin", () => ({ hkey: "hk-ok2" }));
  const d = await controller.login({
    username: "alice",
    password: "secret",
    relayUrl: "http://relay.test/",
    targetUrl: "https://sync.ankiweb.net/",
    profileId: "p1",
    client: mock,
    preflightFetch: (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch,
  });
  assert.equal(d.ok, true, "probe CORS/network error falls back to normal login");
  assert.ok(mock.calls.some((c) => c.method === "SyncLogin"));
});

test("relay preflight: probe timeout fails fast with the timeout message", async () => {
  mock.calls = [];
  const hangingFetch = ((_url: string, init?: RequestInit) => {
    return new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal) {
        if (signal.aborted) {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
          return;
        }
        signal.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      }
    });
  }) as unknown as typeof fetch;
  const res = await controller.login({
    username: "alice",
    password: "secret",
    relayUrl: "http://relay.test/",
    targetUrl: "https://sync.example.test/",
    profileId: "p1",
    client: mock,
    preflightFetch: hangingFetch,
    preflightTimeoutMs: 60,
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorKind, "RELAY_UNREACHABLE");
  assert.match(res.error ?? "", /连接到同步服务器超时/);
  assert.match(res.errorDetail ?? "", /连通性超时/);
  assert.equal(mock.calls.length, 0, "SyncLogin not called after probe timeout");
});

test("relay preflight: logged-in sync relay failure keeps hkey and never opens the login overlay", async () => {
  await seedAccount({ relayUrl: "http://relay.test/", targetUrl: "http://47.1.2.3:8080/" });
  mock.calls = [];
  const rawIpFailure = jsonFetch(
    { error: "raw-ip-unsupported", code: "raw-ip-unsupported", hint: "configure a relay" },
    502,
    { "x-anki-relay-error": "raw-ip-unsupported" },
  ) as unknown as typeof fetch;
  const result = await controller.syncNow({
    profileId: "p1",
    client: mock,
    preflightFetch: rawIpFailure,
  });
  assert.equal(result.status, "error");
  assert.equal(result.errorKind, "RELAY_UNREACHABLE");
  assert.equal(result.auth, undefined, "relay failure is not an auth error");
  assert.match(result.error ?? "", /转发服务器无法访问同步服务器/);
  assert.match(result.errorDetail ?? "", /configure a relay/);
  assert.equal(mock.calls.length, 0, "no SyncCollection after failed preflight");
  const kept = account.getSyncAccount("p1");
  assert.ok(kept, "saved account/hkey must be kept");
  assert.equal(kept.hkey, "hk-123");
  assert.equal(controller.getSyncRuntimeState().account?.username, "alice");
  assert.equal(controller.getSyncRuntimeState().errorKind, "RELAY_UNREACHABLE");
  assert.equal(controller.getToolbarSyncState("p1").status, "error");

  // syncAction (toolbar): relay failure must not open the login overlay and keeps the hkey
  const action = await controller.syncAction({
    client: mock,
    profileId: "p1",
    source: "toolbar",
    preflightFetch: rawIpFailure,
  });
  assert.equal(action?.status, "error");
  assert.equal(action?.errorKind, "RELAY_UNREACHABLE");
  assert.equal(overlay.getSyncOverlayState().kind, "none", "no login overlay on relay failure");
  assert.equal(mock.calls.length, 0);
  assert.equal(account.getSyncAccount("p1")?.hkey, "hk-123");
});

/* ========================================================================== */
/* Client-direct mode ("客户端直连", advanced)                               */
/* ========================================================================== */

test("direct mode endpoint, account normalization and resolveEndpointUpdate", () => {
  assert.equal(endpoint.buildDirectEndpoint("http://192.0.2.10:8080/"), "http://192.0.2.10:8080/");
  assert.equal(endpoint.buildDirectEndpoint("http://host:27701/anki/"), "http://host:27701/anki/");
  assert.equal(endpoint.buildDirectEndpoint("https://sync.example.test"), "https://sync.example.test/");
  assert.equal(
    endpoint.buildSyncEndpoint("relay", "http://127.0.0.1:8081/", "https://sync.ankiweb.net/"),
    endpoint.buildRelayEndpoint("http://127.0.0.1:8081/", "https://sync.ankiweb.net/"),
  );
  assert.equal(
    endpoint.buildSyncEndpoint("direct", "http://127.0.0.1:8081/", "http://192.0.2.10:8080/"),
    "http://192.0.2.10:8080/",
  );

  // Legacy account without mode -> relay.
  const legacy = account.normalizeSyncAccount({
    username: "alice",
    hkey: "hk",
    relayUrl: "http://127.0.0.1:8081/",
    targetUrl: "https://sync.ankiweb.net/",
  });
  assert.equal(legacy.mode, "relay");
  assert.equal(endpoint.connectionModeOf(legacy), "relay");
  assert.equal(endpoint.connectionModeOf(null), "relay");
  assert.equal(
    account.buildSyncAuth(legacy).endpoint,
    endpoint.buildRelayEndpoint("http://127.0.0.1:8081/", "https://sync.ankiweb.net/"),
  );

  const direct = account.normalizeSyncAccount({
    username: "alice",
    hkey: "hk",
    relayUrl: "http://127.0.0.1:8081/",
    targetUrl: "http://192.0.2.10:8080/",
    mode: "direct",
  });
  assert.equal(direct.mode, "direct");
  assert.equal(endpoint.connectionModeOf(direct), "direct");
  assert.equal(account.buildSyncAuth(direct).endpoint, "http://192.0.2.10:8080/");

  // direct: shard (absolute URL) -> new target; relay-style endpoint ignored.
  const base = { relayUrl: "http://127.0.0.1:8081/", targetUrl: "http://192.0.2.10:8080/" };
  assert.deepEqual(endpoint.resolveEndpointUpdate(base, "https://sync2.example.test/", "direct"), {
    targetUrl: "https://sync2.example.test/",
  });
  assert.equal(
    endpoint.resolveEndpointUpdate(
      base,
      endpoint.buildRelayEndpoint(base.relayUrl, "http://other.example.test:27701/"),
      "direct",
    ),
    null,
  );
  assert.equal(endpoint.resolveEndpointUpdate(base, base.targetUrl, "direct"), null);
  // relay mode still decodes relay-style endpoints.
  assert.deepEqual(
    endpoint.resolveEndpointUpdate(base, endpoint.buildRelayEndpoint(base.relayUrl, "http://other.example.test:27701/")),
    { targetUrl: "http://other.example.test:27701/" },
  );
});

test("last endpoint settings remember mode/addresses without credentials", () => {
  assert.equal(account.getLastEndpointSettings(), null);
  account.setLastEndpointSettings({
    mode: "direct",
    relayUrl: "http://127.0.0.1:8081/",
    targetUrl: "http://192.0.2.10:8080/",
  });
  const last = account.getLastEndpointSettings();
  assert.deepEqual(last, {
    mode: "direct",
    relayUrl: "http://127.0.0.1:8081/",
    targetUrl: "http://192.0.2.10:8080/",
  });
  const storedRaw = storage.getItem(account.LAST_ENDPOINT_STORAGE_KEY) ?? "";
  assert.ok(!storedRaw.includes("hkey") && !storedRaw.includes("alice"));
  account.setLastEndpointSettings({ mode: "relay" });
  assert.equal(account.getLastEndpointSettings().mode, "relay");
  assert.equal(account.getLastEndpointSettings().targetUrl, "http://192.0.2.10:8080/");
});

test("direct login skips relay preflight, talks to the target directly and saves mode", async () => {
  let preflightCalls = 0;
  const preflightFetch = (async () => {
    preflightCalls += 1;
    throw new Error("preflight must not run in direct mode");
  }) as unknown as typeof fetch;
  let loginEndpoint = "";
  mock.on("SyncLogin", (req) => {
    loginEndpoint = req.endpoint;
    return { hkey: "hk-direct", endpoint: "http://192.0.2.10:8080/" };
  });

  const res = await controller.login({
    username: "alice",
    password: "pw",
    mode: "direct",
    relayUrl: "not a valid relay url", // ignored in direct mode
    targetUrl: "http://192.0.2.10:8080/",
    profileId: "p1",
    client: mock,
    preflightFetch,
  });
  assert.equal(res.ok, true);
  assert.equal(preflightCalls, 0);
  assert.equal(loginEndpoint, "http://192.0.2.10:8080/");
  const saved = account.getSyncAccount("p1");
  assert.equal(saved.mode, "direct");
  assert.equal(saved.targetUrl, "http://192.0.2.10:8080/");
  assert.equal(saved.hkey, "hk-direct");
  assert.equal(account.getLastEndpointSettings().mode, "direct");
  assert.equal(account.getLastEndpointSettings().targetUrl, "http://192.0.2.10:8080/");

  // Direct validation only checks the target (invalid target rejected, no RPC).
  mock.calls = [];
  const bad = await controller.login({
    username: "alice",
    password: "pw",
    mode: "direct",
    targetUrl: "ftp://bad",
    profileId: "p1",
    client: mock,
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.errorKind, "VALIDATION");
  assert.match(bad.error ?? "", /同步服务器地址格式不正确/);
  assert.equal(mock.calls.length, 0);
});

test("direct login network/CORS failure shows direct-specific error (not auth, not relay)", async () => {
  const raw =
    "发生网络错误。\n\n错误详情：HTTP POST request to http://192.0.2.10:8080/sync/hostKey failed: Failed to execute 'send' on 'XMLHttpRequest': Failed to load 'http://192.0.2.10:8080/sync/hostKey'.";
  mock.on("SyncLogin", () => {
    throw rpcError("NETWORK_ERROR", raw);
  });
  const res = await controller.login({
    username: "alice",
    password: "pw",
    mode: "direct",
    targetUrl: "http://192.0.2.10:8080/",
    profileId: "p1",
    client: mock,
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorKind, "NETWORK_ERROR");
  assert.equal(res.error, "无法连接到同步服务器");
  assert.match(res.errorDetail ?? "", /客户端直连模式/);
  assert.match(res.errorDetail ?? "", /混合内容/);
  assert.match(res.errorDetail ?? "", /CORS|跨域/);
  assert.match(res.errorDetail ?? "", /Failed to load/);
  assert.ok(!/用户名或密码错误/.test((res.error ?? "") + (res.errorDetail ?? "")));
  assert.ok(!/转发服务器|Cloudflare/.test((res.error ?? "") + (res.errorDetail ?? "")));
  assert.equal(res.auth, undefined);
  assert.equal(account.getSyncAccount("p1"), null);
  assert.equal(controller.getSyncRuntimeState().phase, "error");
  assert.equal(controller.getSyncRuntimeState().error, "无法连接到同步服务器");
  assert.match(controller.getSyncRuntimeState().errorDetail ?? "", /客户端直连模式/);

  // classifySyncError: direct vs relay network wording
  const directInfo = errors.classifySyncError(rpcError("NETWORK_ERROR", raw), "login", { mode: "direct" });
  assert.equal(directInfo.network, true);
  assert.equal(directInfo.auth, false);
  assert.equal(directInfo.title, "无法连接到同步服务器");
  assert.match(directInfo.detail ?? "", /客户端直连模式/);
  assert.match(directInfo.detail ?? "", /Access-Control-Expose-Headers: anki-original-size/);
  assert.match(directInfo.detail ?? "", /Failed to load/);
  const relayInfo = errors.classifySyncError(rpcError("NETWORK_ERROR", raw), "login");
  assert.equal(relayInfo.title, "无法连接同步服务器，请检查转发服务器地址与网络连接。");
});

test("direct login 5xx is a server error (not auth, not relay)", async () => {
  mock.on("SyncLogin", () => {
    throw rpcError("SYNC_OTHER_ERROR", "AnkiWeb 服务出现错误，请稍后重试。");
  });
  const res = await controller.login({
    username: "alice",
    password: "pw",
    mode: "direct",
    targetUrl: "http://192.0.2.10:8080/",
    profileId: "p1",
    client: mock,
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorKind, "SYNC_OTHER_ERROR");
  assert.equal(res.error, "AnkiWeb 服务出现错误，请稍后重试。");
  assert.ok(!/用户名或密码错误/.test(res.error ?? ""));
  assert.ok(!/转发服务器|Cloudflare/.test((res.error ?? "") + (res.errorDetail ?? "")));
  assert.equal(res.auth, undefined);
  assert.equal(account.getSyncAccount("p1"), null);

  const info = errors.classifySyncError(
    rpcError("SYNC_OTHER_ERROR", "AnkiWeb 服务出现错误，请稍后重试。"),
    "sync",
    { mode: "direct" },
  );
  assert.equal(info.title, "AnkiWeb 服务出现错误，请稍后重试。");
  assert.equal(info.auth, false);
  assert.equal(info.network, false);
  assert.equal(info.relay, false);
  const en = errors.classifySyncError(
    rpcError("SYNC_OTHER_ERROR", "AnkiWeb encountered a problem. Please try again in a few minutes."),
    "login",
    { mode: "direct" },
  );
  assert.equal(en.title, "AnkiWeb encountered a problem. Please try again in a few minutes.");
  // Relay mode keeps the existing generic mapping for the same error.
  const relayMode = errors.classifySyncError(
    rpcError("SYNC_OTHER_ERROR", "AnkiWeb 服务出现错误，请稍后重试。"),
    "login",
  );
  assert.equal(relayMode.title, "登录失败，请检查服务器地址或稍后重试。");
});

test("direct mode: missing CORS-exposed anki-original-size (DB/sanity message) gets a direct hint, not the generic login failure", async () => {
  const msg = "请使用「检查数据库」功能，然后再次同步。若问题仍然存在，请在设置界面中进行强制单向同步。";
  mock.on("SyncLogin", () => {
    throw rpcError("SYNC_OTHER_ERROR", msg);
  });
  const res = await controller.login({
    username: "alice",
    password: "pw",
    mode: "direct",
    targetUrl: "http://192.0.2.10:8080/",
    profileId: "p1",
    client: mock,
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorKind, "SYNC_OTHER_ERROR");
  assert.equal(res.error, "同步服务器响应异常（客户端直连）");
  assert.match(res.errorDetail ?? "", /Access-Control-Expose-Headers: anki-original-size/);
  assert.match(res.errorDetail ?? "", /检查数据库/);
  assert.ok(!/用户名或密码错误/.test((res.error ?? "") + (res.errorDetail ?? "")));
  assert.ok(!/转发服务器|Cloudflare/.test((res.error ?? "") + (res.errorDetail ?? "")));
  assert.equal(account.getSyncAccount("p1"), null);
  const info = errors.classifySyncError(rpcError("SYNC_OTHER_ERROR", msg), "sync", { mode: "direct" });
  assert.equal(info.title, "同步服务器响应异常（客户端直连）");
  assert.match(info.detail ?? "", /Access-Control-Expose-Headers/);
  // Relay mode keeps its existing generic behavior.
  const relayInfo = errors.classifySyncError(rpcError("SYNC_OTHER_ERROR", msg), "login");
  assert.equal(relayInfo.title, "登录失败，请检查服务器地址或稍后重试。");
});

test("direct 403/auth remains the official credential error", async () => {
  mock.on("SyncLogin", () => {
    throw rpcError("SYNC_AUTH_ERROR", "用户名或密码错误，请重试。");
  });
  const res = await controller.login({
    username: "alice",
    password: "wrong",
    mode: "direct",
    targetUrl: "http://192.0.2.10:8080/",
    profileId: "p1",
    client: mock,
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorKind, "SYNC_AUTH_ERROR");
  assert.equal(res.error, "用户名或密码错误，请重试。");
  assert.equal(account.getSyncAccount("p1"), null);
});

test("direct syncNow uses the target endpoint, skips relay preflight, keeps hkey on network failure and clears it on auth failure", async () => {
  await seedAccount({ mode: "direct", targetUrl: "http://192.0.2.10:8080/" });
  let preflightCalls = 0;
  const preflightFetch = (async () => {
    preflightCalls += 1;
    throw new Error("preflight must not run in direct mode");
  }) as unknown as typeof fetch;
  let authEndpoint = "";
  mock.on("SyncCollection", (req) => {
    authEndpoint = req.auth.endpoint;
    throw rpcError("NETWORK_ERROR", "发生网络错误。");
  });

  const result = await controller.syncNow({ profileId: "p1", client: mock, preflightFetch });
  assert.equal(preflightCalls, 0);
  assert.equal(authEndpoint, "http://192.0.2.10:8080/");
  assert.equal(result.status, "error");
  assert.equal(result.errorKind, "NETWORK_ERROR");
  assert.equal(result.error, "无法连接到同步服务器");
  assert.match(result.errorDetail ?? "", /客户端直连模式/);
  assert.equal(result.auth, undefined);
  assert.ok(account.getSyncAccount("p1"), "hkey kept on network failure");
  assert.equal(account.getSyncAccount("p1").hkey, "hk-123");
  assert.equal(account.getSyncAccount("p1").mode, "direct");
  assert.equal(controller.getSyncRuntimeState().account?.username, "alice");

  // syncAction (toolbar): direct network error must not open the login overlay.
  const action = await controller.syncAction({ client: mock, profileId: "p1", source: "toolbar" });
  assert.equal(action?.status, "error");
  assert.equal(action?.error, "无法连接到同步服务器");
  assert.equal(overlay.getSyncOverlayState().kind, "none");

  // Auth error in direct mode still clears hkey.
  mock.handlers.clear();
  mock.on("SyncCollection", () => {
    throw rpcError("SYNC_AUTH_ERROR", "用户名或密码错误，请重试。");
  });
  const authResult = await controller.syncNow({ profileId: "p1", client: mock });
  assert.equal(authResult.status, "error");
  assert.equal(authResult.auth, true);
  assert.equal(account.getSyncAccount("p1"), null);
});

test("direct sync completes as synced with unified message and keeps mode across endpoint updates", async () => {
  await seedAccount({ mode: "direct", targetUrl: "http://192.0.2.10:8080/" });
  let calls = 0;
  mock.on("SyncCollection", (req) => {
    calls += 1;
    if (calls === 1) {
      assert.equal(req.auth.endpoint, "http://192.0.2.10:8080/");
      return { required: "NO_CHANGES", hostNumber: 2, newEndpoint: "https://sync2.example.test/" };
    }
    // Second sync uses the updated target directly.
    assert.equal(req.auth.endpoint, "https://sync2.example.test/");
    return {
      required: "NO_CHANGES",
      hostNumber: 3,
      newEndpoint: endpoint.buildRelayEndpoint("http://127.0.0.1:8081/", "http://other.example.test:27701/"),
    };
  });
  mock.on("SyncMedia", () => ({}));
  mock.on("MediaSyncStatus", () => ({ active: false }));

  const r1 = await controller.syncNow({ profileId: "p1", client: mock });
  assert.equal(r1.status, "synced");
  assert.equal(r1.message, "同步完成。");
  let a1 = account.getSyncAccount("p1");
  assert.equal(a1.mode, "direct");
  assert.equal(a1.targetUrl, "https://sync2.example.test/");

  const r2 = await controller.syncNow({ profileId: "p1", client: mock });
  assert.equal(r2.status, "synced");
  assert.equal(r2.message, "同步完成。");
  a1 = account.getSyncAccount("p1");
  assert.equal(a1.mode, "direct");
  // Relay-style newEndpoint is ignored in direct mode.
  assert.equal(a1.targetUrl, "https://sync2.example.test/");
});

test("isMixedContentRisk detects HTTPS pages with HTTP non-loopback targets", () => {
  assert.equal(preflight.isMixedContentRisk("http://192.0.2.10:8080/", { protocol: "https:" }), true);
  assert.equal(preflight.isMixedContentRisk("http://sync.example.test/", { protocol: "https:" }), true);
  assert.equal(preflight.isMixedContentRisk("http://127.0.0.1:8080/", { protocol: "https:" }), false);
  assert.equal(preflight.isMixedContentRisk("http://localhost:8080/", { protocol: "https:" }), false);
  assert.equal(preflight.isMixedContentRisk("http://[::1]:8080/", { protocol: "https:" }), false);
  assert.equal(preflight.isMixedContentRisk("https://sync.example.test/", { protocol: "https:" }), false);
  assert.equal(preflight.isMixedContentRisk("http://192.0.2.10:8080/", { protocol: "http:" }), false);
  assert.equal(preflight.isMixedContentRisk("not a url", { protocol: "https:" }), false);
});

test("probeDirectTarget reports reachable, http-error, timeout, mixed-content, network and invalid", async () => {
  const calls: Array<{ url: string; init: any }> = [];
  const ok = await preflight.probeDirectTarget("http://192.0.2.10:8080/", {
    fetchImpl: (async (url: string, init: any) => {
      calls.push({ url: String(url), init });
      return { status: 200 };
    }) as any,
  });
  assert.equal(ok.kind, "ok");
  assert.equal(ok.status, 200);
  assert.match(ok.message, /HTTP 200/);
  assert.match(ok.message, /Access-Control-Expose-Headers: anki-original-size/);
  assert.equal(calls[0].url, "http://192.0.2.10:8080/health");
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.cache, "no-store");
  assert.equal(calls[0].init.credentials, "omit");

  const nf = await preflight.probeDirectTarget("http://192.0.2.10:8080/", {
    fetchImpl: (async () => ({ status: 404 })) as any,
  });
  assert.equal(nf.kind, "ok");
  assert.match(nf.message, /HTTP 404/);
  assert.match(nf.message, /health 不可用不影响同步/);
  const na = await preflight.probeDirectTarget("http://192.0.2.10:8080/", {
    fetchImpl: (async () => ({ status: 405 })) as any,
  });
  assert.equal(na.kind, "ok");
  assert.match(na.message, /HTTP 405/);

  const he = await preflight.probeDirectTarget("http://192.0.2.10:8080/", {
    fetchImpl: (async () => ({ status: 503 })) as any,
  });
  assert.equal(he.kind, "http-error");
  assert.equal(he.status, 503);
  assert.match(he.message, /HTTP 503/);

  const net = await preflight.probeDirectTarget("http://192.0.2.10:8080/", {
    fetchImpl: (async () => {
      throw new TypeError("Failed to fetch");
    }) as any,
  });
  assert.equal(net.kind, "network");
  assert.match(net.message, /未允许跨域|CORS|跨域/);
  assert.match(net.message, /浏览器扩展/);
  assert.match(net.message, /Access-Control-Expose-Headers: anki-original-size/);

  const to = await preflight.probeDirectTarget("http://192.0.2.10:8080/", {
    timeoutMs: 60,
    fetchImpl: ((_url: string, init: any) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      })) as any,
  });
  assert.equal(to.kind, "timeout");
  assert.match(to.message, /超时/);

  const bad = await preflight.probeDirectTarget("ftp://bad", {
    fetchImpl: (async () => ({ status: 200 })) as any,
  });
  assert.equal(bad.kind, "invalid");

  const anki = await preflight.probeDirectTarget("https://sync.ankiweb.net/", {
    fetchImpl: (async () => {
      throw new TypeError("Failed to fetch");
    }) as any,
  });
  assert.equal(anki.kind, "network");
  assert.match(anki.message, /AnkiWeb 官方服务器不支持/);

  // HTTPS page + HTTP non-loopback target: mixed-content is reported.
  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = { location: { protocol: "https:" } };
  try {
    const mixed = await preflight.probeDirectTarget("http://192.0.2.10:8080/", {
      fetchImpl: (async () => {
        throw new TypeError("Failed to fetch");
      }) as any,
    });
    assert.equal(mixed.kind, "mixed-content");
    assert.match(mixed.message, /混合内容/);
    assert.match(mixed.message, /CORS|跨域/);
    const okRisk = await preflight.probeDirectTarget("http://192.0.2.10:8080/", {
      fetchImpl: (async () => ({ status: 200 })) as any,
    });
    assert.equal(okRisk.kind, "ok");
    assert.match(okRisk.message, /混合内容/);
    const loop = await preflight.probeDirectTarget("http://127.0.0.1:27701/", {
      fetchImpl: (async () => ({ status: 200 })) as any,
    });
    assert.equal(loop.kind, "ok");
    assert.ok(!/混合内容/.test(loop.message));
  } finally {
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
  }
});

test("relay preflight raw-ip/edge errors include the advanced direct alternative hint", async () => {
  assert.match(preflight.DIRECT_ALTERNATIVE_HINT, /客户端直连/);
  const rawIp = await preflight.checkRelayReachability("http://relay.test/", "http://192.0.2.10:8080/", {
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({ error: "upstream target is a bare IP address", code: "raw-ip-unsupported" }),
        { status: 502, headers: { "content-type": "application/json", "x-anki-relay-error": "raw-ip-unsupported" } },
      )) as any,
  });
  assert.equal(rawIp.ok, false);
  if (!rawIp.ok) {
    assert.ok(rawIp.failure.detail.includes(preflight.DIRECT_ALTERNATIVE_HINT));
    assert.match(rawIp.failure.detail, /客户端直连/);
    assert.match(rawIp.failure.detail, /HTTPS 域名/);
  }
  const edge = await preflight.checkRelayReachability("http://relay.test/", "https://sync.example.test/", {
    fetchImpl: (async () =>
      new Response(JSON.stringify({ error: "cloudflare-edge-error", code: "cloudflare-edge-error" }), {
        status: 502,
        headers: { "content-type": "application/json", "x-anki-relay-error": "cloudflare-edge-error" },
      })) as any,
  });
  assert.equal(edge.ok, false);
  if (!edge.ok) assert.ok(edge.failure.detail.includes(preflight.DIRECT_ALTERNATIVE_HINT));
});
