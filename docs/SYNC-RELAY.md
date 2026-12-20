# Anki Web NG Sync Relay Server (Relay)

This project includes a **lightweight HTTP relay proxy** (`server/relay.mjs`) that forwards Anki sync requests
from the browser/client to a **sync server configured by the user**:

- Official AnkiWeb: `https://sync.ankiweb.net/`
- Or any self-hosted sync server (e.g. the official `SimpleServer` / a self-hosted Anki sync service, `http://` or `https://`)

> **Important: the relay is not a sync server and stores no data.** It does not parse or modify the Anki sync protocol, does not authenticate users,
> and does not store collections/media; it only forwards HTTP and adds browser cross-origin (CORS) headers to responses. This relay is the product's only backend.
> All sync data ultimately resides on the upstream sync server configured by the user.

```
Browser (Anki Web NG frontend / wasm core)
        │  HTTP request (endpoint = http://127.0.0.1:8081/t/<base64url(targetBase)>/)
        ▼
Sync relay server server/relay.mjs (default 127.0.0.1:8081, stateless)
        │  Forwards method/path/query/binary body/sync-related request headers as-is
        ▼
User-configured upstream sync server (AnkiWeb https://sync.ankiweb.net or a self-hosted sync server)
```

## 1. File List

| Path | Description |
| --- | --- |
| `server/relay.mjs` | Relay server implementation (Node.js 18+, ESM, uses only built-in modules `http`/`https`/`url`, zero third-party dependencies) |
| `server/start.sh` | Startup script (default `127.0.0.1:8081`, supports `--host`/`--port`/`--target`/`--allowed-hosts`, etc.) |
| `server/test.mjs` | Automated tests (Node built-in test runner; includes end-to-end tests against a mock upstream and a real-protocol fixture upstream) |
| `server/README.md` | Quick start guide |
| `docs/SYNC-RELAY.md` | This document: relay rules, client contract, security, and tests |
| `server/test-fixtures/upstream-sync-server/` | **Test-only** upstream sync server fixture (reuses the official core `SimpleServer`; not a product backend, not started with the product) |

## 2. Quick Start

Requires Node.js 18 or later (verified on Node 24); no `pnpm install` or any npm dependencies needed.

```bash
# Default listen 127.0.0.1:8081 (no default upstream; target determined by request path/header)
./server/start.sh

# Equivalent to
node server/relay.mjs

# Specify a default upstream (used when neither /t/ path nor X-Anki-Target is used)
./server/start.sh --target https://sync.ankiweb.net

# Custom listen address/port and host allowlist
./server/start.sh --host 0.0.0.0 --port 8081 --target https://sync.ankiweb.net   --allowed-hosts sync.ankiweb.net

# Health check (returned by the relay itself, not forwarded)
curl -i http://127.0.0.1:8081/health
# HTTP/1.1 200 OK
# {"status":"ok","service":"anki-sync-relay","uptimeSec":...}
```

Optional environment variables (equivalent to command-line flags):

| Variable | Default | Description |
| --- | --- | --- |
| `RELAY_HOST` | `127.0.0.1` | Listen address; keep default for local-only use; set `0.0.0.0` for container/LAN deployments |
| `RELAY_PORT` | `8081` | Listen port; `0` means a random port (the actual address is printed in the startup log) |
| `RELAY_TARGET` | empty | Default upstream URL (absolute `http://`/`https://` URL, may include a path prefix such as `https://example.com/anki`); when empty, requests without a target return `400` |
| `RELAY_ALLOWED_HOSTS` | empty (any http/https allowed) | Comma-separated upstream host allowlist, e.g. `sync.ankiweb.net,sync26.ankiweb.net,sync.example.com` or `127.0.0.1:27701`; matches `host` (including non-default port) or `hostname` (exact match, no wildcards); not in the allowlist returns `403`. AnkiWeb may redirect a login to a numbered shard host (`sync26.ankiweb.net`, etc.), so with an allowlist include those shard hosts (or narrow it to `sync*.ankiweb.net` by other means / leave it empty) |
| `RELAY_MAX_BODY_BYTES` | `268435456` (256MB) | Single request body byte limit; exceeding it returns `413`; `0` means unlimited |
| `RELAY_UPSTREAM_TIMEOUT_MS` | `120000` | Upstream connect/response timeout (ms; triggers when the socket is idle); timeout returns `504`; `0` means unlimited |
| `RELAY_INSECURE_TLS` | unset | Set to `1`/`true` to skip upstream HTTPS certificate verification (only for self-hosted sync servers with self-signed certificates/tests) |
| `NODE` | `node` | Node executable path used by `start.sh` |

Stopping: foreground `Ctrl+C` (SIGINT) or `kill <pid>` (SIGTERM). The relay stops accepting new connections, waits for in-flight requests to finish,
and force-closes connections still open after 3 seconds.

## 3. Target Selection Contract (Client Integration)

The relay determines the upstream target by the following priority:

1. **Path prefix (recommended; clients use this contract)**: `/t/<base64url(targetBase)>/<rest>`
   → forwards to `<targetBase>/<rest>` (query string preserved).
2. **`X-Anki-Target: <url>` header** (when the path does not start with `/t/`)
   → forwards the entire original path `/<path>` (including query) to `<url>/<path>`.
3. **`RELAY_TARGET` environment variable** (when neither of the above is present)
   → forwards the entire original path to `<RELAY_TARGET>/<path>`. If `RELAY_TARGET` is unset and neither of the first two applies → `400`.

Exception: `/health` is the relay's own health check and is always returned by the relay as `200` JSON, never forwarded (even when `RELAY_TARGET` is set).
Note that `/t/<token>/health` is forwarded to the upstream's `/health` as a normal sync path.

### 3.1 Client Endpoint Contract (Important)

The browser client (wasm core) uses the sync endpoint:

```
http://127.0.0.1:8081/t/<base64url(targetBase)>/
```

Where:

- `relayBase` is the relay address (default `http://127.0.0.1:8081`, may include a path prefix such as a reverse proxy mounted under `/relay/`);
- `targetBase` is the upstream sync server root address (starts with `http://` or `https://`, may include a path prefix, **no trailing `/`**;
  the relay also strips a trailing `/` from `targetBase` before concatenating);
- `<base64url(targetBase)>` is the standard base64url encoding of the `targetBase` UTF-8 bytes (**no `=` padding**, alphabet `A-Za-z_0-9-`),
  Node idiom: `Buffer.from(targetBase, 'utf8').toString('base64url')`;
- Since the client appends the request path after the endpoint, actual requests look like:

```
POST http://127.0.0.1:8081/t/<token>/sync/hostKey
POST http://127.0.0.1:8081/t/<token>/sync/meta
POST http://127.0.0.1:8081/t/<token>/sync/start
GET  http://127.0.0.1:8081/t/<token>/msync/begin?k=...
```

The relay forwards to:

```
POST <targetBase>/sync/hostKey
POST <targetBase>/sync/meta
POST <targetBase>/sync/start
GET  <targetBase>/msync/begin?k=...
```

Compatible mount prefix: if the relay is deployed under a subpath (e.g. reverse proxy prefix `/relay/`, client endpoint
`http://127.0.0.1:8081/relay/t/<token>/`), the request path is `/relay/t/<token>/<rest>`; as long as the token decodes to a valid
`http(s)` target, the relay ignores the mount prefix before `/t/` and forwards `<rest>` to `<targetBase>/<rest>`.
The `/t/` path target takes priority over `X-Anki-Target` and `RELAY_TARGET`.

### 3.2 Common Target Encoding Examples

| Upstream sync server | `targetBase` | base64url token | Client endpoint |
| --- | --- | --- | --- |
| Official AnkiWeb | `https://sync.ankiweb.net` | `aHR0cHM6Ly9zeW5jLmFua2l3ZWIubmV0` | `http://127.0.0.1:8081/t/aHR0cHM6Ly9zeW5jLmFua2l3ZWIubmV0/` |
| Self-hosted sync server (local 27701) | `http://127.0.0.1:27701` | `aHR0cDovLzEyNy4wLjAuMToyNzcwMQ` | `http://127.0.0.1:8081/t/aHR0cDovLzEyNy4wLjAuMToyNzcwMQ/` |
| Self-hosted server with path prefix | `https://sync.example.com/anki` | `aHR0cHM6Ly9zeW5jLmV4YW1wbGUuY29tL2Fua2k` | `http://127.0.0.1:8081/t/aHR0cHM6Ly9zeW5jLmV4YW1wbGUuY29tL2Fua2k/` |

Generate a token for any target:

```bash
node -e "console.log(Buffer.from(process.argv[1], 'utf8').toString('base64url'))" https://sync.ankiweb.net
```

### 3.3 X-Anki-Target and RELAY_TARGET Examples

```bash
# X-Anki-Target: access /sync/hostKey directly, upstream specified by header
curl -X POST http://127.0.0.1:8081/sync/hostKey   -H 'X-Anki-Target: https://sync.ankiweb.net'   -H 'Content-Type: application/octet-stream'   -H 'anki-sync: {"v":11,"k":"","c":"test","s":"test"}'   --data-binary @login.zst

# RELAY_TARGET: set default upstream at startup, client accesses /sync/... directly
RELAY_TARGET=https://sync.ankiweb.net ./server/start.sh
curl -X POST http://127.0.0.1:8081/sync/hostKey ...
```

## 4. Relay Behavior Details

### 4.1 Requests

- **Method preserved**: `GET`/`POST`/`OPTIONS`/`HEAD`/`PUT`… are forwarded as-is (CORS preflight `OPTIONS` is the exception, see 4.3).
- **Path and query preserved**: the original `/<rest>` and `?query` are appended to the target `targetBase` as-is;
  e.g. target `http://host/anki`, request `/t/<token>/sync/meta?x=1` → `http://host/anki/sync/meta?x=1`.
- **Request body streamed as-is**: no parsing, decompression, or recompression (zstd and other binary data are byte-for-byte identical); no short buffering timeout is set.
- **Preserved request headers**: `content-type`, `anki-sync`, `anki-original-size`, `accept`, and other end-to-end request headers (e.g. `anki-*`).
- **Dropped/reset request headers**:
  - hop-by-hop: `connection`, `keep-alive`, `proxy-authenticate`, `proxy-authorization`, `te`, `trailer`, `transfer-encoding`, `upgrade`;
  - `host`: reset to the upstream's `host[:port]`;
  - `origin`, `referer`, `cookie`: not forwarded, to avoid leaking browser page origin and cookies to upstream;
  - `x-anki-target`: relay-internal control header, not forwarded.
- **Request body limit**: `RELAY_MAX_BODY_BYTES` (default 256MB). If `content-length` exceeds the limit, returns `413` immediately;
  without `content-length` (chunked), counts while reading and aborts the upstream request immediately with `413` once exceeded.

### 4.2 Responses

- **Passed through as-is**: upstream status code, status message, response body (streaming pipe, unmodified and unbuffered), response headers
  (`content-type`, `anki-original-size`, `content-disposition`, etc.; `location` is rewritten as described below).
- **Redirects are not followed automatically, but `307`/`308` `Location` values are rewritten to same-origin relay URLs**: the status code and body are returned to the client unchanged, while `Location` becomes `<relay mount>/t/<base64url(new target base)>/<path>`. This keeps the browser XHR on the relay origin instead of letting it follow an absolute cross-origin `Location` (which would bypass the relay and fail CORS). When `Location` is a bare server base (e.g. AnkiWeb's `https://sync26.ankiweb.net/` after `POST /sync/meta`), the original protocol path and query are preserved (`/t/<token26>/sync/meta?...`). The old-base → new-base mapping is cached in memory for 10 minutes (at most 64 entries) so later requests skip the extra redirect round trip; correctness does not depend on the cache. `301`/`302`/`303` are still returned with `Location` unchanged.
- Upstream hop-by-hop response headers are dropped; upstream `Access-Control-*` headers are ignored and injected uniformly by the relay (to avoid duplicates).
- **CORS injection** (all responses, including error responses):

  ```
  Access-Control-Allow-Origin: *
  Access-Control-Allow-Methods: GET, POST, OPTIONS
  Access-Control-Allow-Headers: content-type, anki-sync, anki-original-size, x-anki-target
  Access-Control-Expose-Headers: anki-original-size, location, content-type
  Access-Control-Max-Age: 600
  ```

  If a browser preflight requests additional headers, the relay appends them to `Access-Control-Allow-Headers`;
  if the preflight carries `Access-Control-Request-Private-Network: true`, it additionally returns `Access-Control-Allow-Private-Network: true`.
- **CORS preflight**: an `OPTIONS` request with `Access-Control-Request-Method` or `Origin` is treated as preflight,
  **not forwarded upstream**, and after validating the target returns `204 No Content` directly (with the CORS headers above); an invalid target returns `400`.
  A plain `OPTIONS` without preflight characteristics is forwarded upstream as a normal method.
- **Error codes** (errors generated by the relay itself, all with CORS headers, `content-type: application/json`, JSON body `{"error": ...}`):

  | Status | Scenario |
  | --- | --- |
  | `400` | Invalid `/t/` token, target not an absolute `http(s)` URL, no target (no `RELAY_TARGET`, path/header target), invalid `X-Anki-Target`, invalid target on preflight |
  | `403` | Target host not in the `RELAY_ALLOWED_HOSTS` allowlist |
  | `413` | Request body exceeds `RELAY_MAX_BODY_BYTES` |
  | `502` | Upstream connection failed (connection refused, DNS failure, connection reset, etc.) |
  | `504` | Upstream timeout (no response/activity within `RELAY_UPSTREAM_TIMEOUT_MS`) |
  | `200` | `GET/HEAD /health` (the relay's own health check JSON) |
  | `405` | Non-`GET/HEAD` access to `/health` |

  Upstream business status codes (e.g. `403` for login failure, `400` for protocol errors) are **passed through as-is**; `307`/`308` keep status/body, with `Location` rewritten to a same-origin relay URL.

### 4.3 Streaming and Disconnect Handling

- Request and response bodies are both streamed (`data` events/`pipe`), so multi-ten-MB collections or media are not read into memory in full;
- If the client disconnects early, the relay destroys the corresponding upstream request/response to avoid connection leaks;
- If the upstream response drops midway, the relay aborts the client response without crashing the process;
- Upstream connection errors, timeouts, `req`/`res` `error` events, and malformed requests (`clientError`) are all caught and handled.

## 5. Logging

Logs go to stdout, one line per request like:

```
[relay] 2026-01-01T00:00:00.000Z POST sync.ankiweb.net /sync/hostKey -> 200 123ms req=456B res=789B
[relay] 2026-01-01T00:00:00.000Z OPTIONS sync.ankiweb.net /sync/hostKey -> 204 2ms req=0B res=0B
[relay] 2026-01-01T00:00:00.000Z listening on http://127.0.0.1:8081
```

- Only records: method, target host, path (truncated to 160 chars, **without query string**), status code, duration, request bytes, response bytes;
- **Does not log** request/response bodies (login bodies contain usernames/passwords; sync data is compressed binary), request/response headers (the `anki-sync` header contains the hkey);
- Uses no third-party logging/analytics services; writes nothing to disk.

## 6. Security Notes and Limitations

- **SSRF risk**: the relay is an open forwarding proxy and by default allows forwarding to any `http://`/`https://` host (including private addresses and localhost).
  - By default it only listens on `127.0.0.1`, accessible only from the local machine;
  - To listen on `0.0.0.0` or deploy publicly, you **must** configure the `RELAY_ALLOWED_HOSTS` allowlist, and are advised to pair it with firewall/network isolation/reverse-proxy authentication;
  - Do not run the relay without an allowlist on untrusted networks.
- **Never stores, caches, or modifies** any sync data; no built-in TLS termination; no account system or access control;
  `/health` and preflight need no authentication; all other requests are authenticated by the upstream sync server (the relay only passes through).
- **Credential passthrough**: login request bodies (zstd-compressed username/password) and the host key in the `anki-sync` header pass through the relay to upstream as-is;
  the relay does not log them, but link security depends on whether HTTPS is used between you and upstream. For public/HTTPS page deployments, terminate TLS with an HTTPS reverse proxy
  (nginx/Caddy, etc.) and then forward to the local relay (`RELAY_HOST=127.0.0.1`);
  browsers block access to an `http://` relay from HTTPS pages (Mixed Content), so the client endpoint should then use an `https://` relay address.
- **Self-signed upstream certificates**: temporarily skip verification with `RELAY_INSECURE_TLS=1` in private-network/test environments; in production, add the self-signed CA to the system trust store
  or use a trusted certificate rather than disabling verification long-term.
- **CORS is `*`**: any web page can send requests to the local relay; authentication still happens upstream (requires the correct username/password/hkey).
  Local use carries no additional risk; if you worry about malicious pages probing local services, restrict targets via `RELAY_ALLOWED_HOSTS` or restrict origins at the reverse proxy.
- **Request body limit**: default 256MB; full sync of large collections/media exceeding this returns `413`; increase `RELAY_MAX_BODY_BYTES` if needed.
- **Timeout**: default 120s idle timeout; slow transfers of large files do not trigger it as long as data keeps flowing.

## 7. End-to-End Tests

### 7.1 Automated Tests

```bash
node server/test.mjs
```

Test coverage (all using Node built-in modules `node:test` / `node:assert`, no third-party dependencies):

- Starts a local mock upstream HTTP server simulating `/sync/hostKey`, `/sync/meta`, `/msync/*`, `308` redirects, and binary responses;
- Starts `server/relay.mjs` as a child process (`RELAY_PORT=0` random port);
- Covers:
  - `GET /health` returns `200` JSON (with CORS);
  - `/t/<token>/sync/meta` relay: method, path, query, binary body (byte-for-byte identical), `anki-sync`/`content-type`/`anki-original-size`/`accept` headers preserved, `host` reset, `cookie`/`origin`/`referer`/`x-anki-target` not forwarded; response body as-is, `anki-original-size` preserved, CORS injected without duplicating upstream CORS headers;
  - `GET /msync/begin?k=...&v=...` (query and GET method preserved, binary response as-is);
  - CORS preflight `OPTIONS` returns `204` without forwarding upstream; preflight with an invalid target returns `400`;
  - Non-preflight `OPTIONS` is forwarded as a normal method;
  - `X-Anki-Target` path (header not forwarded, cookie/origin dropped);
  - `RELAY_TARGET` default upstream and priority (`/t/` > `X-Anki-Target` > `RELAY_TARGET`), target with path prefix, target with trailing `/`;
  - Invalid token/target and missing target return `400` JSON + CORS;
  - `RELAY_ALLOWED_HOSTS` allowlist (rejected `403`, matched `200`);
  - Upstream `308` redirect not followed; `Location` rewritten to a same-origin relay URL (`/t/<new base>/<same protocol path + query>`), with the new server base cached for later requests;
  - Upstream unreachable `502`, upstream timeout `504` (both with CORS);
  - `RELAY_MAX_BODY_BYTES` over-limit `413` (both `content-length` and chunked);
  - Client mid-request disconnect does not crash the relay;
  - Mount prefix compatibility (`/relay/t/<token>/sync/meta` ignores the prefix and forwards to upstream `/sync/meta`);
  - Logs contain no request body/query/`anki-sync` header contents;
  - `SIGTERM` graceful shutdown;
  - **Real sync protocol end-to-end (fixture upstream)**: starts `server/test-fixtures/upstream-sync-server` (official core `SimpleServer`, port 27701),
    accesses via relay `/t/<token>/health`, `/t/<token>/sync/hostKey` (real zstd-encoded login request, verifies the returned host key),
    and invalid credentials returning `403` (verifies the relay passes through upstream business status codes as-is).

### 7.2 Test Upstream Fixture (Test-only, Not a Product Backend)

`server/test-fixtures/upstream-sync-server/` is a **test-only** upstream sync server:

- It reuses the official core `anki::sync::http_server::SimpleServer` and implements the official Anki sync protocol (`/sync/*`, `/msync/*`, `/health`);
- **It is not a product backend** and is not part of the product's startup scripts/architecture; the only product backend is `server/relay.mjs`;
- Purpose: verify end-to-end "browser/client → relay → real sync server" official-protocol relay (health check, login, protocol requests/responses);
- The binary is at `server/test-fixtures/upstream-sync-server/bin/test-upstream-sync-server` (sources in the same directory).

Start the fixture manually:

```bash
cd server/test-fixtures/upstream-sync-server
TEST_USER1=test:test TEST_BASE=/tmp/anki-upstream-fixture TEST_PORT=27701   ./bin/test-upstream-sync-server
# Log: TEST-ONLY upstream sync fixture listening on http://127.0.0.1:27701

# In another terminal start the relay, then access the fixture through the relay:
./server/start.sh &
TOKEN=$(node -e "console.log(Buffer.from('http://127.0.0.1:27701').toString('base64url'))")
curl -i "http://127.0.0.1:8081/t/$TOKEN/health"        # passes through upstream /health -> 200
```

Environment variables: `TEST_HOST`/`SYNC_HOST` (default `127.0.0.1`), `TEST_PORT`/`SYNC_PORT` (default `27701`; `0` random),
`TEST_BASE`/`SYNC_BASE` (default `/tmp/anki-upstream-fixture`), `TEST_USER1..N`/`SYNC_USER1..N` (format `username:password`;
defaults to `test:test` when none are set). Data lands in `TEST_BASE/<username>/`; for tests only, can be deleted at any time.

To rebuild the fixture from source (requires a Rust toolchain and this repo's `core/` dependencies; local protoc is at `.toolchains/protoc/bin/protoc`):

```bash
cd server/test-fixtures/upstream-sync-server
PROTOC=../../../.toolchains/protoc/bin/protoc cargo build --release --offline
mkdir -p bin && cp target/release/test-upstream-sync-server bin/
```

### 7.3 curl Demo (can target the fixture / real upstream directly if the mock upstream is unavailable)

```bash
# 1) Start the relay (default 127.0.0.1:8081)
./server/start.sh &

# 2) Health check: 200 JSON
curl -i http://127.0.0.1:8081/health

# 3) Health check via relay against the fixture (upstream http://127.0.0.1:27701)
TOKEN=$(node -e "console.log(Buffer.from('http://127.0.0.1:27701').toString('base64url'))")
curl -i "http://127.0.0.1:8081/t/$TOKEN/health"

# 4) Log in to the fixture via relay (real protocol: zstd-compressed {"u":"test","p":"test"})
printf '{"u":"test","p":"test"}' | zstd -c > /tmp/login.zst
curl -i -X POST "http://127.0.0.1:8081/t/$TOKEN/sync/hostKey"   -H 'Content-Type: application/octet-stream'   -H 'anki-sync: {"v":11,"k":"","c":"test","s":"test"}'   --data-binary @/tmp/login.zst
# Expected: 200, body is zstd-compressed {"key":"<sha1(user:pass)>"}, header anki-original-size: ...

# 5) Invalid credentials: upstream returns 403, passed through as-is by relay
printf '{"u":"nobody","p":"wrong"}' | zstd -c | curl -i -X POST "http://127.0.0.1:8081/t/$TOKEN/sync/hostKey"   -H 'Content-Type: application/octet-stream'   -H 'anki-sync: {"v":11,"k":"","c":"test","s":"test"}'   --data-binary @-

# 6) CORS preflight: 204
curl -i -X OPTIONS "http://127.0.0.1:8081/t/$TOKEN/sync/hostKey"   -H 'Origin: http://localhost:5173'   -H 'Access-Control-Request-Method: POST'   -H 'Access-Control-Request-Headers: content-type, anki-sync'
```

## 8. Relationship to AnkiWeb / Self-Hosted Sync Servers

- The relay is only a **forwarder**: it can forward to official AnkiWeb (`https://sync.ankiweb.net`) as well as to a self-hosted sync server;
  the relay itself is not AnkiWeb and provides no AnkiWeb functionality (no collection/media storage, no account registration, no sync state).
- When forwarding to AnkiWeb, the account is your AnkiWeb account and data is ultimately stored on AnkiWeb; when forwarding to a self-hosted sync server,
  the account and data are managed by that server.
- Why the relay is needed: the browser frontend runs on an arbitrary origin (e.g. `http://localhost:5173`) and faces CORS restrictions when accessing the upstream sync server directly;
  the relay injects CORS headers uniformly and encodes the target in the path, allowing the browser to access AnkiWeb or any self-hosted sync server.
- Client configuration: in sync settings, set the endpoint to `http://127.0.0.1:8081/t/<base64url(targetBase)>/` (see 3.1).

## 9. Troubleshooting

| Symptom | Cause / Fix |
| --- | --- |
| `/health` unreachable | Relay not started/wrong port; check `RELAY_HOST`/`RELAY_PORT` and the startup log `listening on ...` |
| Request returns `400` JSON `no sync target` | `RELAY_TARGET` is unset, and the path is not `/t/<token>/...` and there is no `X-Anki-Target` header |
| Request returns `400` JSON `invalid target token` | Token is not the unpadded base64url encoding of the target URL, or the decoded value is not an absolute `http(s)` URL |
| Request returns `403` JSON `not in RELAY_ALLOWED_HOSTS` | Target host not in the allowlist; check that the host (including non-default port) matches the allowlist |
| Request returns `502` JSON `upstream connection failed` | Upstream unreachable/connection refused/DNS failure; verify the upstream address and network |
| Request returns `504` JSON `upstream timeout` | Upstream does not respond within `RELAY_UPSTREAM_TIMEOUT_MS`; check upstream or increase the timeout |
| Request returns `413` | Request body exceeds `RELAY_MAX_BODY_BYTES`; increase the value (and the reverse proxy's body limit) |
| Browser reports a CORS error | Confirm you are accessing the relay address; the relay injects CORS headers on all responses, and preflight should be `204` |
| Browser reports Mixed Content | An HTTPS page accessed an `http://` relay; give the relay an HTTPS reverse proxy or use a local HTTP debug page |
| Upstream uses a self-signed HTTPS certificate and errors | In test environments temporarily use `RELAY_INSECURE_TLS=1`; in production trust its CA |
| Upstream 307/308 redirect | Relay does not follow it server-side; `Location` is rewritten to a same-origin `/t/<new base>/<path>` so the browser follows it through the relay. With `RELAY_ALLOWED_HOSTS` set, include the redirected shard host (e.g. `sync26.ankiweb.net`) or the follow-up request gets `403 target-not-allowed` |
