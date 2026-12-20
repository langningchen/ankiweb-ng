# Cloudflare Workers Deployment and Same-Origin Combined Service

Anki Web NG is a pure frontend application + sync relay. This page explains how to bind the "application static files" and the "sync relay server" into a **same-origin single service** and deploy it to Cloudflare Workers.

- **Online addresses**: <https://anki.langningchen.com> (custom domain, recommended; the default relay server is this origin) and <https://ankiweb-ng.langningchen.workers.dev> (workers.dev, kept available)
- Worker name `ankiweb-ng`; final deployment 2026-12-19: Version ID `fa328e29-b5ff-4f44-9820-3a98242078f1` (16:54, default UI language en-US; reproducible buildId = first 12 chars of wasm sha256 `1d9c0aede85f`; assets: `index-BdeYB-s8.js`, `index-D62foZxl.css`; SharedWorker `anki.shared.worker-BDhgjYQO.js`; wasm 37,103,725 B)
- **Architecture**: Browser → same-origin Worker (static assets + `/t/` relay + `/health`) → official AnkiWeb or a publicly reachable self-hosted sync server
- Browser default relay server = **current page origin** (`DEFAULT_RELAY_URL` in `src/features/sync/endpoint.ts`), so after opening the combined service or Worker address there is no need to fill in the relay server again.

```text
Local preview (same-origin combined service):
  Browser ──► http://127.0.0.1:4173/ (server/app.mjs)
                ├─ static dist/ (index.html / assets / i18n / anki_core.wasm, SPA fallback, caching, Range)
                ├─ /t/<base64url(target)>/<rest>  ──► target sync server (AnkiWeb / self-hosted)
                ├─ /relay/t/<token>/<rest> (compatibility prefix)
                └─ /health

Local development (Vite):
  Browser ──► http://localhost:5173/ (vite dev)
                ├─ /t/, /relay/t/, /health ──proxy──► http://127.0.0.1:8081 (server/relay.mjs)
                └─ everything else served by Vite

Cloudflare Workers:
  Browser ──► https://anki.langningchen.com/ (custom domain) or https://ankiweb-ng.langningchen.workers.dev/
                (worker/index.mjs)
                ├─ /t/<token>/<rest>, /relay/t/..., /health, /anki_core.wasm ──► Worker logic
                ├─ other paths ──► env.ASSETS (dist/ static files; not_found_handling = SPA fallback)
                └─ Worker fetch ──► https://sync.ankiweb.net or a public self-hosted sync server
```

## 1. Local Same-Origin Combined Service (server/app.mjs)

`server/app.mjs` is a zero-dependency Node 18+ HTTP server: the same origin serves both the `dist/` static app and the relay endpoints. The relay logic is reused from `server/relay-core.mjs`; `server/relay.mjs` remains as a standalone relay (the original 18 test behaviors are unchanged).

```bash
pnpm build                 # Generate latest dist/ (including public/ assets)
pnpm preview               # = node server/app.mjs, default http://127.0.0.1:4173/
# Open http://127.0.0.1:4173/ to use it; sync dialog default relay server = http://127.0.0.1:4173/
```

`package.json` scripts: `preview` points to `node server/app.mjs`; the old behavior is kept as `preview:vite` (`vite preview`); `relay` (`node server/relay.mjs`, default 8081) is unchanged.

### Development mode (pnpm relay + pnpm dev)

`vite.config.ts` dev server has proxies: `^/t/`, `^/relay/t/`, `^/health$` → `http://127.0.0.1:8081`. Therefore:

```bash
pnpm relay                 # Terminal 1: standalone relay server http://127.0.0.1:8081/
pnpm dev                   # Terminal 2: Vite http://localhost:5173/
# Page default relay server = http://localhost:5173/; /t/ requests are proxied to the 8081 relay
```

### Combined service behavior

- Static: correct MIME; `/` and extensionless SPA routes fall back to `index.html`; `index.html` returns `no-cache, no-store, must-revalidate`; `/assets/*` (hashed assets) returns `public, max-age=31536000, immutable`; `media-sw.js` is not cached; other assets (`anki_core.wasm`, `i18n/*.json`) are cached for 1 hour; supports `HEAD` and single-range `Range` (206/416).
- Safe paths: explicitly rejects `..` (including `%2e%2e`, `%2f`, backslashes, NUL, malformed percent-encoding), returning 400/403/404 without leaking files outside `dist/`; missing extension-bearing assets or paths under `/assets/`, `/i18n/` return 404.
- Relay: `/t/<base64url(target)>/<rest>`, `/relay/t/...` compatibility prefix, `/health` (same JSON and CORS headers as relay); relay semantics match `server/relay.mjs` (see table below and [SYNC-RELAY.md](SYNC-RELAY.md)).
- Options: `--host`/`--port`/`--dir` or environment variables `HOST` (default `127.0.0.1`), `PORT` (default `4173`, `0` for random), `APP_DIST_DIR` (default repo-root `dist/`); relay configuration uses `RELAY_ALLOWED_HOSTS`, `RELAY_MAX_BODY_BYTES`, `RELAY_UPSTREAM_TIMEOUT_MS`, `RELAY_INSECURE_TLS`, `RELAY_TARGET`.
- When `dist/` is absent or lacks `index.html`, prints a clear prompt to run `pnpm build` first and exits non-zero; `SIGINT`/`SIGTERM` shut down gracefully; logs contain no query/request body/credentials.

## 2. Cloudflare Workers Deployment

### Prerequisites

- Built `dist/`: `pnpm build` (note: every `pnpm build` wipes and rebuilds `dist/`, so `worker/prepare-assets.mjs` must be rerun afterwards, or simply use `pnpm deploy:cloudflare`).
- Logged-in wrangler (verified version 4.171.0 locally): `wrangler login` or existing `~/.config/.wrangler` OAuth credentials; do not write tokens into the repo or paste them into logs.
- No need to add wrangler as a project dependency (global `wrangler` on this machine is enough); pin the version with `pnpm add -D wrangler` if needed.

### Deploy commands

```bash
pnpm build && pnpm deploy:cloudflare
# Equivalent to:
pnpm build && node worker/prepare-assets.mjs && wrangler deploy
```

`worker/prepare-assets.mjs` does two things (required!):

1. The raw `dist/anki_core.wasm` is about **35.3 MiB**, exceeding the Cloudflare Workers static asset **25 MiB single-file** limit (without this, `wrangler deploy` reports `Asset too large`). The script generates `dist/anki_core.wasm.gz` using maximum gzip compression (about **10.07 MiB**).
2. Writes `dist/.assetsignore` to exclude the raw `dist/anki_core.wasm` from the asset upload.

### Cloudflare Workers Builds (Git integration)

When the Worker is connected to the GitHub repository (Workers & Pages → `ankiweb-ng` → Settings → Build), use:

| Setting | Value |
| --- | --- |
| Git account / repository | `81672884` / `ankiweb-ng` |
| Production branch | `master` |
| Build command | `pnpm run build:cloudflare` (same as `pnpm run build && node worker/prepare-assets.mjs`) |
| Deploy command | `npx wrangler deploy` |
| Preview command (Enable Preview builds) | `npx wrangler preview` (default) |

Builds installs dependencies automatically (`pnpm install --frozen-lockfile`; lockfile v9 works with the build image's default pnpm 9.10). **The build command must include `worker/prepare-assets.mjs`**, otherwise `wrangler deploy` fails with `Asset too large` for the raw 35.3 MiB `dist/anki_core.wasm`. A successful build log contains `[cf-assets] raw wasm ... -> gz ...; wrote dist/.assetsignore`. `npx wrangler preview` is the Preview command, not the Deploy command; preview builds run for non-`master` branches and do not promote the production custom domain.

The Worker intercepts `/anki_core.wasm` in `run_worker_first`, reads `/anki_core.wasm.gz` from `ASSETS`, and serves it with `Content-Type: application/wasm` + `Content-Encoding: gzip` + `encodeBody: "manual"` (`manual` prevents the runtime from compressing it again and double-gzipping). Browser `fetch` decompresses automatically to the raw wasm bytes; the Cloudflare edge also negotiates via `Accept-Encoding` (transfers about 10.1 MiB when gzip is supported, otherwise returns 37,032,378 decoded bytes). The local Node combined service still serves the raw `dist/anki_core.wasm` directly.

Local Worker development/verification:

```bash
pnpm build && pnpm dev:cloudflare   # = node worker/prepare-assets.mjs && wrangler dev
# default http://127.0.0.1:8787/
```

### wrangler.toml

```toml
name = "ankiweb-ng"
main = "worker/index.mjs"
compatibility_date = "2026-12-15"   # newest date supported by workerd bundled with local wrangler 4.171.0
workers_dev = true

# Custom domain: Workers Domains automatically manages DNS records and issues TLS certificates; available alongside workers.dev
routes = [
  { pattern = "anki.langningchen.com", custom_domain = true },
]

[assets]
directory = "./dist"
binding = "ASSETS"
not_found_handling = "single-page-application"
run_worker_first = ["/t/*", "/relay/t/*", "/health", "/anki_core.wasm"]

[vars]
RELAY_ALLOWED_HOSTS = ""
RELAY_MAX_BODY_BYTES = "268435456"
RELAY_UPSTREAM_TIMEOUT_MS = "120000"
```

- `/t/*`, `/relay/t/*`, `/health`, `/anki_core.wasm` enter the Worker first; other requests are served directly from `dist/` by Cloudflare, with unmatched paths falling back to `index.html` per `not_found_handling = "single-page-application"` (SPA deep links such as `/browse` and `/add` open the corresponding window via the frontend's `parseScreenLocation`).
- `compatibility_date` must not be later than the newest date supported by workerd bundled with the local wrangler; for 4.171.0 the maximum is `2026-12-15` (using 2026-12-18 makes `wrangler dev` report `newest date supported ... is 2026-12-15`).
- `worker/index.mjs` uses only Web APIs (`fetch`, `Headers`, `TransformStream`, `TextDecoder`, etc.) and does not depend on Node compatibility layers.

### Environment variables and allowlist

| Variable | Default | Description |
| --- | --- | --- |
| `RELAY_ALLOWED_HOSTS` | empty (any http/https allowed) | Comma-separated upstream host allowlist (host or hostname, e.g. `sync.ankiweb.net,sync.example.com`). Recommended for public/private deployments; edit `wrangler.toml [vars]` then redeploy with `wrangler deploy`, or configure via `wrangler secret put RELAY_ALLOWED_HOSTS` / Dashboard. Currently left empty so users can reach any **publicly reachable** self-hosted sync server through the same Worker. |
| `RELAY_MAX_BODY_BYTES` | `268435456` (256MB) | Single request body limit; exceeding it returns 413. Still constrained by the Cloudflare platform inbound request body limit (see below). |
| `RELAY_UPSTREAM_TIMEOUT_MS` | `120000` | Upstream fetch timeout (ms); timeout returns 504; `0` = unlimited. |

Allowlist example:

```toml
[vars]
RELAY_ALLOWED_HOSTS = "sync.ankiweb.net,sync.example.com"
```

### Custom domain

A custom domain **`anki.langningchen.com`** is currently bound (zone `langningchen.com`, zone_id `<zone_id>`), while `workers.dev` remains available: in `wrangler.toml`:

```toml
workers_dev = true
routes = [
  { pattern = "anki.langningchen.com", custom_domain = true },
]
```

Running `wrangler deploy` prints:

```text
  https://ankiweb-ng.langningchen.workers.dev
  anki.langningchen.com (custom domain)
```

- **DNS and TLS are handled automatically by Workers Domains**: after binding with `custom_domain = true`, Cloudflare automatically creates/manages the proxied DNS record for the hostname (public DNS returns Cloudflare edge IPs such as `104.21.4.139` / `172.67.154.29`) and issues/renews the certificate automatically (verified certificate `subject=CN=langningchen.com`, `issuer=Google Trust Services WE1`, TLS 1.3, verification passed). There is no need to add A/CNAME records manually, and you should not.
- **Propagation time**: certificate/edge route setup may take tens of seconds to a few minutes; during that time requests may fail with TLS `unexpected eof` / `ECONNRESET` or empty HTTP responses; just keep retrying (this deployment was around 20:14 and usable around 20:18). Use `curl -sS https://anki.langningchen.com/health` in a polling loop to confirm.
- **HTTP → HTTPS**: Cloudflare automatically redirects 301 to HTTPS (measured `http://anki.langningchen.com/health` → `Location: https://anki.langningchen.com/health`; `/add?x=1` likewise 301 with the query preserved).
- **Client default relay server**: takes `window.location.origin`, so opening `https://anki.langningchen.com/` automatically sets the default relay server to `https://anki.langningchen.com/`; no frontend change or reconfiguration is needed.
- **Workers Domains API record** (current binding, viewable via `GET /accounts/<account>/workers/domains`): `id=<domain_id>`, `hostname=anki.langningchen.com`, `service=ankiweb-ng`, `environment=production`, `zone_id=<zone_id>`, `enabled=true`, `cert_id=<cert_id>`.
- **Permission notes**: the current OAuth credentials can write Workers/Domains, but reading the zone DNS API returns 403; `wrangler deploy` can still create and bind the custom domain normally. If using lower-privilege credentials causes custom-domain binding in `wrangler deploy` to fail, bind it in the Dashboard (Workers & Pages → `ankiweb-ng` → Settings → Domains & Routes → Add Custom Domain), or call the Workers Domains API: `POST https://api.cloudflare.com/client/v4/accounts/<account_id>/workers/domains` (body contains `hostname`, `service`, `environment`, `zone_id`; never print/commit the OAuth token). After binding, confirm `enabled=true` with `GET /accounts/<account_id>/workers/domains/<id>`.
- **HTML differences between the custom domain and workers.dev**: the `langningchen.com` zone may inject Cloudflare's `/cdn-cgi/challenge-platform/scripts/jsd/main.js` script into HTML responses (Bot/Challenge related, varies with the request ray), so the HTML bytes from the custom domain differ from `workers.dev`, but app asset references and functionality are identical (Playwright verified no errors). If undesired, adjust the zone's security/Bot settings in the Cloudflare Dashboard.

## 3. Worker Relay Semantics

Routes: `/t/<base64url(targetBase)>/<rest>` and the compatibility prefix `/relay/t/<token>/<rest>`; `/health` returns JSON (not relayed); `OPTIONS` preflight (with `Access-Control-Request-Method` or `Origin`) returns 204 and is not relayed.

- Target parsing and validation match the Node relay: token is UTF-8 base64url without padding; target must be an absolute `http://`/`https://` URL, with no credentials, query, or hash; a path prefix is allowed (trailing `/` stripped).
- Relay: `fetch(targetBase + restPath + search, { method, headers, body, redirect: "manual" })`. Redirects are not followed server-side; `307`/`308` status/body are returned with `Location` rewritten to a same-origin `/t/<new base>/<path + query>` so browser XHR follows through the relay, and the base mapping is cached per isolate (10 min, correctness independent of cache). Response headers such as `anki-original-size`, `content-type`, `anki-sync` are passed through. With `RELAY_ALLOWED_HOSTS` non-empty, include AnkiWeb shard hosts such as `sync26.ankiweb.net` or allowlist the redirected host.
- Stripped request headers: `host` (not set manually), `origin`, `referer`, `cookie`, `x-anki-target`, hop-by-hop headers, `accept-encoding` (so upstream returns uncompressed responses, avoiding auto-decompression/header mismatches), `cf-*`, `x-forwarded-*`, `x-real-ip`, `true-client-ip`, `cdn-loop`. Preserved: `content-type`, `anki-sync`, `anki-original-size`, `content-length`, etc.
- Request bodies are streamed (Workers `fetch` sends chunked to upstream without buffering the whole body); first checks whether `content-length` exceeds `RELAY_MAX_BODY_BYTES`, then counts bytes in-stream via `TransformStream` (exceeding returns 413 and cancels the upstream response).
- **Unified error response structure**: `{"error": "...", "code": "...", "detail": "...", "hint": "..."}` (detail/hint provided as appropriate), with response header `x-anki-relay-error: <code>`; CORS `Access-Control-Expose-Headers` includes `x-anki-relay-error`. Error codes:
  - `invalid-target` (400, token/target invalid or missing; keeps legacy `error` field)
  - `target-not-allowed` (403, rejected by `RELAY_ALLOWED_HOSTS`; keeps `host`)
  - `request-body-too-large` (413; keeps `maxBodyBytes`)
  - `raw-ip-unsupported` (502, target is a bare IPv4/IPv6 address: **no fetch is attempted**, because Workers fetch returns 403 `error code: 1003/1010` for bare IPs)
  - `cloudflare-edge-error` (502, upstream response is a Cloudflare edge/proxy error: status 520-530, `cf-mitigated`, or 403/429/5xx with a `text/plain` body matching `error code: N` / Cloudflare error-page characteristics; `detail` includes the original status and a body snippet)
  - `upstream-unreachable` (502, fetch threw/network failure), `upstream-timeout` (504, timeout), `relay-config-error` (500, invalid configuration).
  - **Real target responses are not misclassified**: only suspicious statuses (403/429/5xx, 520-530, cf-mitigated) trigger reading a body prefix for classification; genuine target 400/403 responses (e.g. AnkiWeb `/sync/hostKey` `400`, invalid hkey `403`, or responses with `anki-sync`/binary) are passed through with original status/headers/body and without `x-anki-relay-error`. The sync core therefore classifies 502/504 as server unreachable/error (not AuthFailed), and the UI no longer falsely reports "incorrect username or password".
- CORS: responses add `Access-Control-Allow-Origin: *`, `Access-Control-Expose-Headers: anki-original-size, location, content-type, x-anki-relay-error`, etc. (same as the Node relay). Same-origin use does not need CORS; it is kept for compatibility with explicitly configured other relays.
- Does not store or parse the sync protocol, and does not log request bodies/credentials/query; the Worker emits no access logs (Cloudflare platform logging policies apply separately).

## 4. Differences from / Limits of the Local Node Combined Service

| Item | Node combined service `server/app.mjs` | Cloudflare Worker `worker/index.mjs` |
| --- | --- | --- |
| Runtime | Node 18+ process | Cloudflare Workers edge (workerd) |
| Static files | Built-in static server (SPA, Range, HEAD, 404 rules) | Cloudflare static assets (SPA fallback, edge caching/compression) |
| Target scope | Can reach local machine/private network (including the local fixture `127.0.0.1:27701`) | **Cannot reach localhost/private networks**; a self-hosted sync server must be **publicly reachable** (the local fixture is only for `server/test.mjs` and local `wrangler dev` verification) |
| Target selection | `/t/...`, `X-Anki-Target` header, `RELAY_TARGET` | Only `/t/...` (plus the `/relay/t/...` compatibility prefix) |
| Request body limit | `RELAY_MAX_BODY_BYTES` default 256MB | Also has `RELAY_MAX_BODY_BYTES`, but the **platform inbound body limit** is smaller: Free/Pro 100MB, Business 200MB, Enterprise up to 5GB (see Cloudflare Workers Limits docs); excess is rejected by the platform with 413. A first full upload of a large collection may exceed the platform limit; official AnkiWeb sync requests are generally far smaller. |
| Request body relay | Preserves the original stream and `content-length` | Workers `fetch` forwards chunked (upstream does not see the original `content-length`); measured to work with AnkiWeb |
| Response body/CPU | No platform limit | No hard response body size limit; subject to Workers CPU/memory limits. Streaming avoids buffering whole bodies. |
| TLS | `RELAY_INSECURE_TLS=1` skips verification (self-signed tests) | Cannot skip verification (Cloudflare verifies upstream TLS) |
| Missing static assets | Extension-bearing or `/assets/`, `/i18n/` paths return 404 | Cloudflare SPA fallback: any unmatched path (including missing `/assets/x.js`, `/i18n/zh-CN.json`) returns `index.html` (200) |
| `/anki_core.wasm` | Serves the raw 37MB file directly | Served from the `.wasm.gz` asset + `Content-Encoding: gzip` (due to the 25MiB single-asset limit); decoded bytes are identical |
| Logs | stdout records method/target host/path/status/duration/byte counts (no query/body/token) | No access logs; only platform errors are visible |

Additional notes:

- The repo's `public/i18n/` has 70 dictionary files (e.g. `ja.json`, `en-US.json`, `zh-TW.json`) and **no `zh-CN.json`** (Simplified Chinese is the source language; in-code strings are used directly), so `GET /i18n/zh-CN.json` returns 404 on the Node combined service and falls back to `index.html` via SPA fallback on Cloudflare; verify i18n static serving with a real language file (e.g. `/i18n/ja.json`).
- If a self-hosted sync server uses a self-signed certificate or plain HTTP, assess TLS yourself; the Worker requests upstream according to the target scheme, while the Worker itself is always served to browsers over HTTPS.
- If the Worker name/URL `ankiweb-ng` is taken, change `name` in `wrangler.toml` to `ankiweb-ng-<suffix>`, redeploy with `wrangler deploy`, and update the addresses on this page.

### Troubleshooting bare IP / target unreachable from Cloudflare (520 / 1003 / 1010)

**Symptoms**

- The sync server address is a bare IP (e.g. `http://192.0.2.10:8080/`, the documentation example address). Cloudflare Workers `fetch` **cannot reach bare IPs** and returns a Cloudflare-generated `403 text/plain` (body `error code: 1010` / `1003`); if a domain is used instead but Cloudflare egress cannot reach the target network/port, edge errors such as `520/521/522/523/524` occur (body e.g. `error code: 520`).
- Under the old behavior these 403s were passed through to the sync core, which maps 403 to `AuthFailed`, so the frontend falsely reported **"incorrect username or password"** (even when the credentials were correct).
- The Worker now normalizes both cases to **502 JSON**:
  - Bare IP: `code: "raw-ip-unsupported"`, `x-anki-relay-error: raw-ip-unsupported` (returned directly during preflight without attempting fetch; detail explains that Workers cannot reach bare IPs, hint gives solutions).
  - Cloudflare edge error: `code: "cloudflare-edge-error"`, `x-anki-relay-error: cloudflare-edge-error` (`detail` e.g. `upstream status 520: error code: 520`).
  - On receiving 502/504, the sync core/UI shows sync server unreachable/server error (no longer a credentials error); `hint` explains the Cloudflare-to-target connectivity problem and available options.
- The target sync server's own 400/403 (e.g. AnkiWeb 403 for a wrong password, 400 for an invalid request) is still **passed through as-is** and is not rewritten to 502.

**Solutions (pick any one)**

1. **Give the sync server a domain + HTTPS (recommended)**: for example domain `sync.example.com`, with nginx/Caddy terminating TLS on 443 and reverse-proxying to `127.0.0.1:8080`; in the client, "Sync server" is `https://sync.example.com/` and "Relay server" stays the default same-origin Worker. Example nginx:

   ```nginx
   server {
     listen 443 ssl;
     server_name sync.example.com;
     ssl_certificate     /etc/letsencrypt/live/sync.example.com/fullchain.pem;
     ssl_certificate_key /etc/letsencrypt/live/sync.example.com/privkey.pem;
     location / {
       proxy_pass http://127.0.0.1:8080;
       proxy_set_header Host $host;
       proxy_http_version 1.1;
       proxy_request_buffering off;
     }
   }
   ```

   The port from Cloudflare to the target must be within Cloudflare-supported ports (HTTPS 443/2053/2083/2087/2096/8443, HTTP 80/8080/8880/2052/2082/2086/2095); even if a domain works on a non-standard port (e.g. 8080), unifying on 443 is recommended.
2. **Cloudflare Tunnel (when the sync server does not expose a public inbound port)**: run `cloudflared tunnel --url http://127.0.0.1:8080` on the sync server (or configure a named Tunnel bound to `sync.example.com`) to get a public HTTPS hostname; set "Sync server" in the client to that HTTPS hostname. The Worker reaches the Tunnel through the Cloudflare edge; the sync server only needs outbound access to Cloudflare.
3. **Self-hosted relay (when the target is private-network-only or reachable from specific networks only)**: run `node server/relay.mjs` or `node server/app.mjs` on a machine that can reach the target sync server, and expose the relay via HTTPS reverse proxy (e.g. `https://relay.example.com`); in the client set "Relay server" to `https://relay.example.com/` and "Sync server" to `http://192.0.2.10:8080/`. The Node relay connects to the target directly and has **no** Cloudflare bare-IP/egress restrictions; configure `RELAY_ALLOWED_HOSTS` and other security settings per [SYNC-RELAY.md](SYNC-RELAY.md).
4. **Do not use a `cloudflare:sockets` TCP fallback**: this implementation does not use TCP sockets inside the Worker to bypass the bare-IP restriction (it would require implementing HTTP/TLS streaming itself, enlarge the SSRF/security surface, and change fetch semantics); prefer domain+HTTPS, Cloudflare Tunnel, or a self-hosted relay.

**Self-check command (using the documentation example address 192.0.2.10; do not put real credentials in commands/logs)**

```bash
TOKEN=$(node -e "console.log(Buffer.from('http://192.0.2.10:8080/').toString('base64url'))")
curl -sS -D - "https://anki.langningchen.com/t/$TOKEN/health"
# HTTP/2 502
# x-anki-relay-error: raw-ip-unsupported
# {"error":"upstream target is a bare IP address","code":"raw-ip-unsupported","detail":"...","hint":"..."}
```

## 5. Verification Record (2026-12-18)

### Local

- `node server/test.mjs`: **26 passed** (relay 18 + combined service 5 + error normalization/passthrough 3: real target 403/400 passed through as-is without `x-anki-relay-error`; Worker pure-function bare-IP/edge-error classification; Worker handler bare IP `raw-ip-unsupported`, 520/1010 `cloudflare-edge-error`, real 403/400 passthrough, 502 `upstream-unreachable`/504 `upstream-timeout`/413 `request-body-too-large`, allowlist/invalid target unified code/header; plus the original relay/combined-service/fixture tests).
- `wrangler dev` locally (workerd) + mock upstream: verified `/`, `/browse`, `/i18n/ja.json`, `/health`, `/anki_core.wasm` (gzip-decoded 37,032,378 bytes), `/t/` relay (method/path/query/body/`anki-sync` preserved, `origin`/`cookie`/`x-anki-target` stripped), `/relay/t/` prefix, 308 + `Location` rewritten same-origin and not followed, OPTIONS 204, invalid target 400, unreachable 502, timeout 504, allowlist 403/allow, `content-length` and streaming body over-limit 413.
- `pnpm preview` + Playwright (Chromium, cold start): page loads, wasm initializes successfully, `/health` reachable same-origin; sync dialog "Server…" default relay server = `http://127.0.0.1:4173/`; "Restore default addresses" restores the same-origin relay + `https://sync.ankiweb.net/`; keeping the default same-origin relay with target set to local fixture `http://127.0.0.1:27701/`, user `test/test` **actually logs in and syncs successfully** (`/sync/hostKey`, `/sync/meta`, `/msync/begin` all 200 via the combined service `/t/` relay, `phase=done`, localStorage `relayUrl=http://127.0.0.1:4173/`).
- Sync controller unit tests: `resolveDefaultRelayUrl` same-origin/fallback rules, same-origin endpoint generation/parsing, and legacy `8081` address compatibility assertions have been added to `src/features/sync/__tests__/sync-controller.test.ts`.

### Online Worker (<https://ankiweb-ng.langningchen.workers.dev>)

The current final deployment Version ID is `eb936f39-48cf-4d73-aa36-ea0ab6029d7d` (21:19 frozen build: `index-DzHcYVz_.js` / `index-D62foZxl.css`; earlier `4529370f-8bc7-41ed-a821-0ce64b2f53e7` was the error-normalization fix version and `bdc8c652-971b-46dc-85f8-bcbf1b35b435` was the initial version). Measured after deployment:

| Check | Result |
| --- | --- |
| `GET /` | 200, `text/html`, identical to the `index.html` built at deploy time (1513 bytes; the current deployment references `/assets/index-DzHcYVz_.js` and `/assets/index-D62foZxl.css`, both 200 after deploy: `text/javascript` 248,375B / `text/css` 14,162B; the custom domain gets zone-injected scripts and is therefore larger than workers.dev) |
| `GET /i18n/ja.json` (a real dictionary) | 200, `application/json`, valid JSON |
| `GET /add`, `/browse`, `/stats`, `/deck-options?deck=1` (SPA deep links) | All 200 and byte-identical to `index.html`; Playwright shows `window-add` / `window-browse` / `window-stats` / `window-deckOptions` respectively, with no page errors |
| `GET /health` | 200 `application/json`: `{"status":"ok","service":"anki-sync-relay","runtime":"cloudflare-workers","uptimeSec":...}`, with CORS headers |
| `GET/HEAD /anki_core.wasm` | 200, `content-type: application/wasm`; with `Accept-Encoding: gzip`: `content-encoding: gzip`, `content-length: 10554779`; decompressed 37,032,378 bytes, magic `0061736d`; without gzip the edge returns the decoded 37,032,378 bytes; in-browser `fetch('/anki_core.wasm')` yields 37,032,378 bytes, magic `0061736d` |
| `POST /t/<b64(https://sync.ankiweb.net)>/sync/hostKey` (`content-type: application/json`, body `{"u":"x","p":"y"}`, no real account used) | Upstream AnkiWeb returns **400** and is passed through as-is: `content-type: text/plain; charset=utf-8`, `content-length: 3`, body `400`, with CORS headers injected; proves the Worker → AnkiWeb relay path and status/header/body passthrough. |
| `OPTIONS /t/<token>/sync/hostKey` (preflight) | 204, `access-control-allow-origin: *`, echoes the requested `x-custom` allowed header |
| `GET /t/@@@/sync/meta` | 400 JSON `{"error":"invalid target token (expect base64url)"}` |
| Playwright online verification | Cold-start home page loads and completes wasm initialization (deck-browser visible); in-page `fetch('/health')` returns `runtime: cloudflare-workers`; in-browser wasm fetch yields 37,032,378 bytes; sync dialog default relay server = `https://ankiweb-ng.langningchen.workers.dev/`, clicking "Restore default addresses" still yields same-origin; `/add`, `/browse`, `/stats`, `/deck-options?deck=1` deep links work; no page errors |

### Custom domain (<https://anki.langningchen.com>)

Setup: add `routes = [{ pattern = "anki.langningchen.com", custom_domain = true }]` to `wrangler.toml` and run `wrangler deploy` (reusing the existing `dist/`, source not rebuilt; output `anki.langningchen.com (custom domain)`, Version ID `f26f10a7-7fee-4a34-b3e0-9c55344dea22`; assets unchanged). The certificate/edge configuration took effect about 3-4 minutes after deployment. Measured:

| Check | Result |
| --- | --- |
| DNS / binding | Public DoH returns Cloudflare proxy IPs (`104.21.4.139` / `172.67.154.29`); Workers Domains API binding `hostname=anki.langningchen.com`, `service=ankiweb-ng`, `environment=production`, `zone_id=<zone_id>`, `enabled=true` |
| TLS certificate | `subject=CN=langningchen.com`, `issuer=C=US, O=Google Trust Services, CN=WE1`, TLS 1.3, `Verify return code: 0 (ok)`, `ssl_verify_result=0`; issued/managed automatically |
| HTTP → HTTPS | `http://anki.langningchen.com/health` → 301 `Location: https://anki.langningchen.com/health`; `/add?x=1` → 301 with the query preserved |
| `GET /` | 200 `text/html`; the SPA shell references `/assets/index-DzHcYVz_.js` and `/assets/index-D62foZxl.css` of the current deployment (both 200: `text/javascript` 248,375B / `text/css` 14,162B) |
| `/add`, `/browse`, `/stats`, `/deck-options?deck=1` | All 200 `text/html`, returning the same SPA shell (with `<div id="root"></div>` and the deployment's asset references; bytes vary with the ray because the zone injects the challenge script) |
| `GET /i18n/ja.json` | 200 `application/json` 174,485B, valid JSON |
| `GET /health` | 200 `application/json`: `{"status":"ok","service":"anki-sync-relay","runtime":"cloudflare-workers",...}`, with CORS headers |
| `GET /anki_core.wasm` (`Accept-Encoding: gzip`) | 200, `content-type: application/wasm`, `content-encoding: gzip`, `content-length: 10554779`; decompressed 37,032,378 bytes, magic `0061736d` |
| `POST /t/<b64(https://sync.ankiweb.net)>/sync/hostKey` (invalid credentials, no real account) | AnkiWeb returns **400** passed through as-is: `content-type: text/plain; charset=utf-8`, `content-length: 3`, body `400`, CORS headers injected; took about 1.23s |
| Playwright cold start (`https://anki.langningchen.com/`) | main-window visible + wasm initialized + deck-browser visible; page `fetch('/health')` = `runtime: cloudflare-workers`; browser wasm fetch 37,032,378 bytes, magic `0061736d`; sync dialog default relay server = `https://anki.langningchen.com/`, clicking "Restore default addresses" still same-origin; `/add`, `/browse`, `/stats`, `/deck-options?deck=1` show `window-add`/`window-browse`/`window-stats`/`window-deckOptions` respectively; unexpected page errors = `[]` |
| `workers.dev` retained | `https://ankiweb-ng.langningchen.workers.dev/` still 200 with identical assets; `/health` 200 JSON |

> Note: when the custom domain was first added, the online build was the 20:00 build (`index-BCypJNgI.js`); the 20:44 error-normalization fix deployment (`4529370f`) shipped the 20:41 build; the final 21:19 frozen build deployment (`eb936f39`) shipped `index-DzHcYVz_.js` / `index-D62foZxl.css`, and the `GET /` and deep-link rows above have been updated for the current version (the page default relay server automatically follows the origin to the current domain).

### Error-normalization fix deployment verification (Version 4529370f, 2026-12-18 20:44)

Deploy command: `node worker/prepare-assets.mjs && wrangler deploy` (used the existing 20:41-built `dist/`, source not rebuilt; assets uploaded 61 new/changed files; output `ankiweb-ng.langningchen.workers.dev` and `anki.langningchen.com (custom domain)`; Version ID `4529370f-8bc7-41ed-a821-0ce64b2f53e7`).

| Check | Result |
| --- | --- |
| Bare IP target (user self-hosted sync server `http://<bare IP>:8080/`, documentation example `http://192.0.2.10:8080`) via custom domain `/t/<token>/health` | **502**, `content-type: application/json; charset=utf-8`, `x-anki-relay-error: raw-ip-unsupported`, `access-control-expose-headers` includes `x-anki-relay-error`; JSON `{"error":"upstream target is a bare IP address","code":"raw-ip-unsupported","detail":"Cloudflare Workers cannot fetch bare IP targets (...); use a domain name with HTTPS or Cloudflare Tunnel","hint":"..."}`; took about 0.65s, no fetch attempted. `workers.dev` likewise returns 502 + header. |
| Domain target unreachable from Cloudflare (`http://<ip>.sslip.io:8080/` example, receiving edge 520) | **502**, `x-anki-relay-error: cloudflare-edge-error`; JSON `code: "cloudflare-edge-error"`, `detail: "upstream status 520: error code: 520"`, includes `hint` (consistent for `/health` and `/sync/meta`; previously 403/520 was passed through). |
| Real AnkiWeb `POST /sync/hostKey` (`content-type: application/json`, invalid body `{"u":"x","p":"y"}`, no real account) | Still **400** passed through as-is: `content-type: text/plain; charset=utf-8`, `content-length: 3`, body `400`, CORS injected; **no** `x-anki-relay-error`. |
| Real AnkiWeb `POST /sync/meta` (zstd body + `anki-sync` with invalid hkey, no real account) | Still **403** passed through as-is: `content-type: text/plain; charset=utf-8`, body `403`, CORS injected; **no** `x-anki-relay-error` (a real target 403 is not misclassified as a Cloudflare edge error). |
| Pages/static assets after deploy | Custom domain `/`, `/add`, `/browse`, `/stats`, `/deck-options?deck=1` all 200 and return the current deployment's SPA shell (`index-B032vRJ9.js`); `/i18n/ja.json` 200; `/health` 200 JSON; `/anki_core.wasm` gzip-decoded 37,032,378 bytes, magic `0061736d`. |
| Online UI false-report verification (Playwright, fake credentials x/y + bare IP target, no real account) | The currently deployed frontend (20:41 build) error box shows "Login failed. Please check the server address or try again later. / AnkiWeb service error, please try again later.", **not "incorrect username or password"**, and does not save the account; the 20:43 workspace frontend already added the `RELAY_UNREACHABLE` classification (matching `raw-ip-unsupported` / `cloudflare-edge-error` / `upstream-unreachable` / `upstream timeout`, etc.), which after the final build deployment shows the "relay server cannot reach sync server/sync server unreachable" wording. |

### Final frozen version deployment verification (Version eb936f39, 2026-12-18 21:19)

Deploy command: `pnpm build && pnpm deploy:cloudflare` (final build after source freeze; `tsc` type check + Vite build 250 modules transformed; `prepare-assets`: raw wasm 35.32 MiB → gz 10.07 MiB; assets read 157 files, uploaded 12 new/changed files; output `ankiweb-ng.langningchen.workers.dev` and `anki.langningchen.com (custom domain)`; **Version ID `eb936f39-48cf-4d73-aa36-ea0ab6029d7d`**).

Asset hashes (final build; post-deploy download sha256 matches local):

- `/assets/index-DzHcYVz_.js`: 248,375 B, sha256 `9651a94b0e43ce47735b08c61843f293aa782ecabcdc8cd22e738aceabfc2e11`
- `/assets/index-D62foZxl.css`: 14,162 B, sha256 `a9a9a6db03321815aacdeaa7b0a34afcefb18cad1f0c52be4c2661ca1d4d3d93`

| Check | Result |
| --- | --- |
| `GET /`, `/add`, `/browse`, `/stats`, `/deck-options?deck=1` | All 200 `text/html`; SPA shell contains `<div id="root"></div>` and references `/assets/index-DzHcYVz_.js` + `/assets/index-D62foZxl.css`; both assets 200 with deployed sha256 matching local (`text/javascript` / `text/css`) |
| `GET /health` | 200 `application/json` `{"status":"ok","service":"anki-sync-relay","runtime":"cloudflare-workers",...}` |
| `GET /i18n/ja.json` | 200 `application/json` 174,485 B, valid JSON |
| `GET /anki_core.wasm` (`Accept-Encoding: gzip`) | 200, `content-type: application/wasm`, `content-encoding: gzip`, `content-length: 10554779`; decompressed **37,032,378** bytes, magic `0061736d` |
| Bare IP target (`http://192.0.2.10:8080/` documentation example; plus the user's bare IP target, IP not recorded in docs) | **502** `application/json; charset=utf-8`, `x-anki-relay-error: raw-ip-unsupported`, `access-control-expose-headers` includes `x-anki-relay-error`, `code: "raw-ip-unsupported"`, includes `detail` / `hint`; preflight returns in about 0.65s |
| Real AnkiWeb `POST /sync/hostKey` invalid JSON body | Still **400** passed through as-is (`text/plain; charset=utf-8`, `content-length: 3`, body `400`, CORS), **no** `x-anki-relay-error` |
| Real AnkiWeb `POST /sync/meta` invalid hkey (zstd + `anki-sync`) | Still **403** passed through as-is (`text/plain; charset=utf-8`, body `403`), **no** `x-anki-relay-error` |
| Playwright online cold start (`https://anki.langningchen.com/`) | main-window + wasm initialized + deck-browser visible; page `fetch('/health')` = `runtime: cloudflare-workers`; browser wasm fetch 37,032,378 bytes, magic `0061736d` |
| Sync dialog defaults / connection mode | Default relay server = `https://anki.langningchen.com/`, "Restore default addresses" still same-origin; the `sync-connection-mode` radio group is visible, with options "Server relay (default)" (selected by default) and "Direct client connection (advanced)" (`sync-mode-relay` / `sync-mode-direct`) |
| Bare IP target + fake credentials x/y (no real account) | Sync error box shows **"The relay server cannot reach the sync server"**; body includes `raw-ip-unsupported` and Cloudflare bare-IP/Tunnel/self-hosted relay hints; does **not** include "incorrect username or password", nor the old "Login failed. Please check the server address or try again later"; sync account not saved; SyncLogin/SyncCollection not called |
| Deep-link pages | `/add`, `/browse`, `/stats`, `/deck-options?deck=1` show `window-add` / `window-browse` / `window-stats` / `window-deckOptions` respectively; unexpected page errors = `[]` (ignoring the browser resource log from the deliberately triggered preflight 502) |
| `workers.dev` | `/` 200, `/health` 200 JSON |

### FSRS parameter compatibility hotfix deployment verification (Version b3dd5e04, 2026-12-18 21:53)

Background: the user's newer desktop Anki stores FSRS parameters in the `fsrsParams6` field of the `deck_config.other` JSON; the old core only read the old field, causing `GetQueuedCards` to fail and the overview to falsely show "completed". Fixed the core (`core/rslib/src/deckconfig/mod.rs`, `storage/deckconfig/mod.rs`) and the frontend (`src/features/study/data.ts` queue errors no longer treated as an empty queue), and rebuilt the wasm. Only the app and Worker were deployed; server nginx was untouched.

Deploy command: `pnpm build && pnpm deploy:cloudflare` (250 modules transformed; `prepare-assets`: raw wasm 35.40 MiB → gz 10.11 MiB; assets 157 files, uploaded 7 new/changed files; Version ID `b3dd5e04-0f0e-412e-a727-e0ddd043eb91`).

- `/assets/index-BPdMWSmr.js`: 248,375 B, sha256 `5fdcf59443f6f26ebe8cace321626778fd5fd69ea92e1df7bc1999ece0e68708`
- `/assets/index-D62foZxl.css`: 14,162 B, sha256 `a9a9a6db03321815aacdeaa7b0a34afcefb18cad1f0c52be4c2661ca1d4d3d93` (unchanged)
- wasm (decompressed 37,122,260 B, magic `0061736d`): sha256 `9651b4bdfe939407c20412b3fa49a7804bf15da3d940629f5c84d5d68d20b849`; gzip transfer 10,597,733 B, sha256 `e7793e08f50e8b25f50a295ba4ab31f04c357b0ff4893fddb2d83f3808282a08`

| Check | Result |
| --- | --- |
| `GET /`, `/add`, `/browse`, `/stats`, `/deck-options?deck=1` | All 200; SPA shell references `/assets/index-BPdMWSmr.js` + `/assets/index-D62foZxl.css`; both assets 200 with deployed sha256 matching local |
| `GET /health` / `/i18n/ja.json` | 200 JSON (health `runtime: cloudflare-workers`; ja.json 174,485 B, valid) |
| `GET /anki_core.wasm` (gzip) | 200 `application/wasm`, `content-encoding: gzip`, `content-length: 10597733`; decompressed 37,122,260 B, magic `0061736d`, sha256 matches local `public/anki_core.wasm`; gzip wire sha256 matches local `dist/anki_core.wasm.gz` |
| Playwright online cold start (`https://anki.langningchen.com/`) | main-window + wasm initialized + deck-browser visible; page `fetch('/health')` = `runtime: cloudflare-workers`; in-browser wasm fetch = 37,122,260 B, magic `0061736d`, sha256 matches above; sync dialog default relay server = `https://anki.langningchen.com/`, restoring defaults still same-origin; unexpected page errors = `[]` |
| `workers.dev` | `/` 200, `/health` 200 JSON |

### wasm cache invalidation + browse performance hotfix deployment verification (Version 0fd0bda1, 2026-12-18 22:02)

Background: the user still reported invalid FSRS parameters; the actual cause was the browser reusing the old wasm (`/anki_core.wasm` served with `Cache-Control: max-age=3600`) and the old SharedWorker possibly still being alive. Fix: the client's `defaultWasmUrl()` appends `?v=<buildId>` to the wasm URL via Vite `define __ANKI_BUILD_ID__` (`Date.now().toString(36)`); the SharedWorker script hash stays `anki.shared.worker-iOTgNosF.js` (avoiding duplicate SharedWorkers). At the same time, BrowserPanel row loading `CHUNK` 8→100, `setRows` throttled at 120ms, and note/card/cardsOfNote caching (measured on the test collection: 1000 rows 4087ms→716ms, headless warm); wasm unchanged (37,122,260 B). Only the app and Worker were deployed; server nginx was untouched.

> Note: `__ANKI_BUILD_ID__` at that time was `Date.now().toString(36)` at build time, so each `pnpm build` changed the buildId and the `index-*.js` hash (this run: `index-D0tDAG5B.js`, buildId `mxt24esw`; different from lead's local build `index-DsqkwfJ2.js` as a build of the same source at a different time). Later Version `1254cd39` changed buildId to the first 12 chars of the wasm content sha256 (`9651b4bdfe93`), making artifacts reproducible, see the next section.

Deploy command: `pnpm build && pnpm deploy:cloudflare` (250 modules transformed; wasm gz 10.11 MiB; assets 157 files, uploaded 6 new/changed files: `index-D0tDAG5B.js`, `store-DgSB_m4B.js`, `data-OhDn5ItZ.js`, `bootstrap-k1mUuRwH.js`, `App-DiqOT72y.js`, `index.html`; Version ID `0fd0bda1-0a72-47ba-bc9c-2fdccee21642`).

- `/assets/index-D0tDAG5B.js`: 248,375 B, sha256 `2fc5fca769d11a0e4adc2eea551ee0c19674ad087a5a3fd14015ccfe12ab8a2e` (online sha256 matches)
- `/assets/index-D62foZxl.css`: 14,162 B, sha256 `a9a9a6db03321815aacdeaa7b0a34afcefb18cad1f0c52be4c2661ca1d4d3d93` (unchanged)
- Other uploaded chunks (store/data/bootstrap/App) are 200 online with sha256 matching local
- wasm (unchanged): decompressed 37,122,260 B, magic `0061736d`, sha256 `9651b4bdfe939407c20412b3fa49a7804bf15da3d940629f5c84d5d68d20b849`; gzip 10,597,733 B, sha256 `e7793e08f50e8b25f50a295ba4ab31f04c357b0ff4893fddb2d83f3808282a08`

| Check | Result |
| --- | --- |
| `GET /`, `/add`, `/browse`, `/stats`, `/deck-options?deck=1` | All 200 SPA shells referencing `/assets/index-D0tDAG5B.js` + `/assets/index-D62foZxl.css`; assets 200 with sha256 matching local |
| `GET /health` / `/i18n/ja.json` | 200 JSON (health `runtime: cloudflare-workers`; ja.json 174,485 B, valid) |
| `GET /anki_core.wasm?v=<buildId>` (measured `?v=mxt24esw`) | 200 `application/wasm`, `content-encoding: gzip`, `content-length: 10597733`, `cache-control: public, max-age=3600`; wire sha256 `e7793e...`; decompressed 37,122,260 B, magic `0061736d`, sha256 `9651b4...`; bytes identical with and without query |
| Playwright online cold start | main-window + wasm initialized + deck-browser visible; intercepted the page's `init` message to the SharedWorker, `options.wasmUrl = https://anki.langningchen.com/anki_core.wasm?v=mxt24esw` (with buildId); SharedWorker script = `/assets/anki.shared.worker-iOTgNosF.js` (hash unchanged); build artifact `store-DgSB_m4B.js` contains `searchParams.set("v","mxt24esw")` in `defaultWasmUrl()` |
| Sync dialog/deep links/errors | Default relay server = `https://anki.langningchen.com/`, reset still same-origin; `/add`/`browse`/`stats`/`/deck-options?deck=1` deep links work; unexpected page errors = `[]` |
| `workers.dev` | `/` references `index-D0tDAG5B.js`; `/anki_core.wasm?v=mxt24esw` 200 `application/wasm` `10597733` |

### Reproducible buildId + final deployment verification (Version 1254cd39, 2026-12-18 22:05)

`__ANKI_BUILD_ID__` now reads the first 12 chars of the sha256 of `public/anki_core.wasm` contents (currently `9651b4bdfe93`), so different page builds with the same wasm share the wasm cache and artifacts are reproducible; the wasm URL is `/anki_core.wasm?v=9651b4bdfe93`. The SharedWorker script hash is still `anki.shared.worker-iOTgNosF.js`; wasm unchanged (37,122,260 B). Server nginx untouched.

Deploy command: `pnpm build && pnpm deploy:cloudflare` (250 modules transformed; assets 157 files, uploaded 6 new/changed files: `index-CUJLLPe6.js`, `store-DYRcNcJ_.js`, `data-BD67T-V7.js`, `bootstrap-D62Sb5z7.js`, `App-Dk6kJJve.js`, `index.html`; Version ID `1254cd39-2435-438e-a122-7290e1b1c668`).

- `/assets/index-CUJLLPe6.js`: 248,375 B, sha256 `748caa981d457e8327488d73fd15d724ccaaf5a309ff6910f6dc4b50e3fa6fb4` (matches lead's local build name; online sha256 matches)
- `/assets/index-D62foZxl.css`: 14,162 B, sha256 `a9a9a6db03321815aacdeaa7b0a34afcefb18cad1f0c52be4c2661ca1d4d3d93` (unchanged)
- `/assets/store-DYRcNcJ_.js`: 358,167 B, sha256 `22b4b9c20c5773d396fcbd7ec379a35e4480eb87356ebf6ac21dfeb5be8ecdaf`, contains `searchParams.set("v","9651b4bdfe93")`
- wasm unchanged: decompressed 37,122,260 B, magic `0061736d`, sha256 `9651b4bdfe939407c20412b3fa49a7804bf15da3d940629f5c84d5d68d20b849`; gzip 10,597,733 B, sha256 `e7793e08f50e8b25f50a295ba4ab31f04c357b0ff4893fddb2d83f3808282a08`

| Check | Result |
| --- | --- |
| `GET /`, `/add`, `/browse`, `/stats`, `/deck-options?deck=1` | All 200 SPA shells referencing `/assets/index-CUJLLPe6.js` + `/assets/index-D62foZxl.css`; uploaded chunks (index/store/data/bootstrap/App/SharedWorker) are 200 online with sha256 matching local (for about the first ~30s after deploy, `index-CUJLLPe6.js` / `data-BD67T-V7.js` briefly fell back to `index.html` via SPA fallback, then recovered as `text/javascript` with matching hashes, due to Cloudflare asset propagation) |
| `GET /health` / `/i18n/ja.json` | 200 JSON (health `runtime: cloudflare-workers`; ja.json 174,485 B, valid) |
| `GET /anki_core.wasm?v=9651b4bdfe93` | 200 `application/wasm`, `content-encoding: gzip`, `content-length: 10597733`, `cache-control: public, max-age=3600`; wire sha256 `e7793e...`; decompressed 37,122,260 B, magic `0061736d`, sha256 `9651b4...`; bytes identical without query |
| Playwright online cold start | main-window + wasm initialized + deck-browser visible; intercepted the SharedWorker `init` message, `options.wasmUrl = https://anki.langningchen.com/anki_core.wasm?v=9651b4bdfe93`; SharedWorker script = `/assets/anki.shared.worker-iOTgNosF.js` (hash unchanged); default relay server = `https://anki.langningchen.com/`, reset still same-origin; unexpected page errors = `[]` |
| `workers.dev` | `/` references `index-CUJLLPe6.js`; `/anki_core.wasm?v=9651b4bdfe93` 200 `application/wasm` `10597733` |

## 6. Security Notes and Troubleshooting

- **Open proxy risk**: when `RELAY_ALLOWED_HOSTS` is empty, the Worker can be used to request any public http/https address (responses and CORS are exposed to browsers). Public deployments should set an allowlist (e.g. allow only `sync.ankiweb.net` and your self-hosted sync server); the current deployment leaves it empty for compatibility with self-hosted sync servers.
- Relayed requests do not log request bodies, credentials, or query; traffic between browser and Worker uses HTTPS. Self-hosted sync servers should also use HTTPS (if the Worker→upstream leg is HTTP, the `anki-sync` header/sync data is sent in plaintext).
- **Sync login reports "incorrect username or password" but credentials are correct / relay returns 403 `error code: 1003/1010` or 520**: the target is likely a bare IP or unreachable from the Cloudflare edge; see "Troubleshooting bare IP / target unreachable from Cloudflare (520 / 1003 / 1010)" above. The updated Worker returns 502 JSON + `x-anki-relay-error` (`raw-ip-unsupported` / `cloudflare-edge-error` / `upstream-unreachable` / `upstream-timeout`), and the frontend shows sync server unreachable/server error instead of a credentials error. Use `curl -sS -D - https://anki.langningchen.com/t/<token>/health` to inspect response headers and `detail` / `hint`; switch to a domain+HTTPS, Cloudflare Tunnel, or a self-hosted Node relay.
- **`Asset too large ... anki_core.wasm`**: `worker/prepare-assets.mjs` was not run (or `pnpm build` was run afterwards and wiped `dist/.assetsignore` and `.wasm.gz`). Rerun `pnpm build && pnpm deploy:cloudflare`.
- **`This Worker requires compatibility date ... newest ... 2026-12-15`**: lower `compatibility_date` in `wrangler.toml`.
- **A few static files briefly 404 right after deploy**: Cloudflare asset/edge propagation takes a few seconds; just retry.
- **TLS `unexpected eof` / `ECONNRESET` / empty HTTP responses right after binding a custom domain**: automatic certificate issuance and edge routing by Workers Domains take tens of seconds to a few minutes; poll with `curl -sS https://anki.langningchen.com/health`, or check `GET /accounts/<account_id>/workers/domains` to confirm the binding has `enabled=true`. If it still fails, check the zone status, conflicting DNS records/other custom domain bindings, and whether `wrangler deploy` output listed `anki.langningchen.com (custom domain)`.
- **Custom domain HTML bytes differ from `workers.dev` / includes an extra `/cdn-cgi/challenge-platform/scripts/jsd/main.js`**: Cloudflare zone-level Bot/Challenge script injection (differs per ray), which is zone configuration rather than Worker behavior; app functionality is unaffected; adjust security settings in the Dashboard if desired.
- **Local `dist/` was rebuilt by another process while verifying the custom domain**: `dist/` is a shared workspace artifact; when comparing SPA HTML, rely on the deployed version's asset names, or rebuild and redeploy before checking. `pnpm build` wipes the prepare outputs, so always deploy with `pnpm deploy:cloudflare` (which includes `prepare-assets`).
- **`/i18n/zh-CN.json` returns HTML / 404**: the repo does not have this file (zh-CN is the source language); verify with a dictionary file that actually exists.
- **Worker cannot access the `127.0.0.1` local fixture**: Workers egress cannot reach the local machine/private network; use `pnpm preview` or `wrangler dev` for local integration, and real AnkiWeb or a public self-hosted sync server online.
- **`pnpm build` reports TypeScript errors**: fix type errors first; the deploy script only prepares assets and uploads, and does not type-check (`pnpm build` = `tsc -p tsconfig.app.json --noEmit && vite build`).

## 7. Related Files

- `server/relay-core.mjs`: relay core (Node `http`/`https` streaming relay, CORS, target parsing, environment parsing).
- `server/relay.mjs`: standalone relay entry (default 8081; behavior/test compatible).
- `server/app.mjs`: same-origin combined service (static `dist/` + relay; default 4173).
- `server/test.mjs`: automated tests for relay + combined service (26 items, including error normalization/real-target passthrough/Worker handler tests).
- `worker/index.mjs`: Cloudflare Worker entry (`/t/`, `/relay/t/`, `/health`, `/anki_core.wasm`; everything else goes to `ASSETS`).
- `worker/prepare-assets.mjs`: generates `dist/anki_core.wasm.gz` and `dist/.assetsignore`.
- `wrangler.toml`: Worker/asset/variable configuration.
- `src/features/sync/endpoint.ts`: browser default relay = current origin; `FALLBACK_RELAY_URL`/`resolveDefaultRelayUrl()`.
- `vite.config.ts`: dev server proxies `/t/`, `/relay/t/`, `/health` → `127.0.0.1:8081`.
- `docs/SYNC-RELAY.md`: rules, CORS, security, and environment variable details for the standalone relay.

### Browse full/official column configuration final deployment (Version b9d69ce3, 2026-12-18 22:29)

- Deploy command: `pnpm build && pnpm deploy:cloudflare`; Version ID `b9d69ce3-7a8e-4c59-ba37-88296257b409`; assets: `index-DaxPnC6M.js` (sha256 `dd62746e93434700e2091dd3537fe07ad7c9af343189945f3b24813cde87e9e5`, online = local), `index-D62foZxl.css` (`a9a9a6db…` unchanged); wasm unchanged (37,122,260 B, sha256 `9651b4bd…`, `?v=9651b4bdfe93`); SharedWorker `anki.shared.worker-iOTgNosF.js` unchanged.
- Online check: `GET /` references `index-DaxPnC6M.js`/`index-D62foZxl.css`; `/anki_core.wasm?v=9651b4bdfe93` gzip-decodes to 37,122,260 B with matching sha256. During this round the cloudflare subagent had a TRANSPORT interruption before reporting after deployment; the Version was confirmed by lead via `wrangler deployments list` (latest 14:29:11Z) and online asset checks; functional regression was covered by QA local e2e and lead's real-collection browser test.
- Related sources: `src/features/browse/columns.ts` (official default columns/collection key mapping/new columns), `format.ts` (location/extractability), `data.ts` (GetConfigJson read/SetConfigJsonNoUndo write-back/decay), `ResultTable.tsx` (virtual scrolling), `BrowserPanel.tsx` (removed 1000 limit, config load/save); see `docs/audit/browse.md` `13.8.

### Batch GetNotesAndCards + browse cache acceleration deployment (Version 3c114409, 2026-12-18 22:55)

- Deploy command: `pnpm build && pnpm deploy:cloudflare` (uploaded 9 files); Version ID `3c114409-7545-418b-8e79-afa0df72d8ca`; assets: `index-BHm8Wr7G.js` (sha256 `5c63c8b45fece053ff925f586c74212a040bc4e51d5f9efbb27588c710101078`, online = local), `index-D62foZxl.css` (`a9a9a6db…` unchanged); SharedWorker `anki.shared.worker-BDhgjYQO.js` (repacked due to proto/core changes, replacing `iOTgNosF`); wasm rebuilt: 37,103,725 B, sha256 `1d9c0aede85f355608804b8101ffc0370014aad4fe317135eb6c41d1a34b0de1`, gzip 10,566,987 B, URL `?v=1d9c0aede85f`.
- Online check: `GET /` references `index-BHm8Wr7G.js`/`index-D62foZxl.css`; online index sha256 matches local; `/anki_core.wasm?v=1d9c0aede85f` gzip-decodes to 37,103,725 B with matching sha256; `/health` 200 `runtime: cloudflare-workers`.
- Core changes: `core/proto/anki/notes.proto` adds `NotesService.GetNotesAndCards(GetNotesAndCardsRequest{nids,cids}) -> GetNotesAndCardsResponse{notes,cards}`; implemented in `core/rslib/src/notes/service.rs`; `build-wasm.sh` rebuilds and `scripts/gen-core.mjs` regenerates `src/core/proto/{services,bundle}.generated.ts` and `core/rpc-services.json`. Frontend: `data.ts/getNotesAndCards`, `BrowserPanel` batch row fetching + cross-search cache (cleared on change/save/window focus) + notetype in-flight deduplication + local strip, `ResultTable` row memo + rAF scrolling. See `docs/audit/browse.md` `13.9.
- Measurements (headless copy of the test collection): 6,450 notes 1188ms (previously 3263ms), 10,026 cards 555ms (previously 2164ms), switch back to notes cache 508ms, batch RPC 1000 cards 19ms, scroll 120 steps 2222ms/maxFrame 29ms, 62 DOM rows; `pnpm test:core` 61 pass. Row colors: note mode only marked (official), exact marked count on the test collection is 0; card mode 2007 suspended/1340 purple flag colors are correct (visible row `is-suspended` bg `rgb(255, 208, 21)`, `is-flag7` bg `rgb(173, 88, 255)`). Regression: QA full e2e two rounds 61 passed (58.4s / 58.7s, including build, no flaky; the old frame handle flake on the mathjax-io test side was hardened in `e2e/mathjax-io.spec.ts`, not a product change). See `docs/QA-REPORT.md`.
 
### Default English UI deployment (Version fa328e29, 2026-12-19 16:54)

- Deploy: `pnpm build && pnpm deploy:cloudflare`; Version ID `fa328e29-b5ff-4f44-9820-3a98242078f1`; assets `index-BdeYB-s8.js` (sha256 `a385af7a4ba397f987194fd7b3577eed7bbac65c5b2e35d31166fe66c68fdac6`, online = local), `index-D62foZxl.css` (unchanged); wasm and SharedWorker unchanged (wasm 37,103,725 B / sha256 `1d9c0aed…` / `?v=1d9c0aede85f`; worker `anki.shared.worker-BDhgjYQO.js`).
- Default UI language changed from `zh-CN` to `en-US`: `src/i18n/runtime.ts` (`DEFAULT_LANGUAGE`), `index.html` (`<html lang="en-US">` and pre-paint fallback), `PINNED_LOCALES` (English first), and `corePreferredLangs()` now resolves to `["en"]` for the core. An explicit stored `localStorage['ankiweb-ng.lang']` is still respected, so users who previously chose Chinese keep `zh-CN`; a fresh visit without storage defaults to English and does not write the key.
- Verification: online `GET /` serves `<html lang="en-US">`; a fresh Playwright context shows `File/Edit/View/Tools/Help`, `Decks/Add/Browse/Stats/Sync`, `Deck list`, `Default`, `Studied 0 cards in 0 seconds today`, and `localStorage['ankiweb-ng.lang'] === null`; a context seeded with `zh-CN` still shows `文件(F)/编辑(E)/…` and `系统默认`. No console/page errors in either check.
- e2e: Playwright `use.storageState` seeds `zh-CN` for the existing Chinese-asserting cases; custom contexts in `merged-server`, `sync` and `transfer` pass `zhStorageState(origin)`; `e2e/i18n-theme.spec.ts` gained a fresh-default English case (5 cases in that file, 62 total). QA ran the full suite twice: **62 passed (59.1 s / 58.7 s)** including build, no flaky. See `docs/QA-REPORT.md`.
