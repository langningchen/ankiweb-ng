# Anki Web NG

> A browser-based recreation of the Anki desktop app, powered by the official Anki Rust core compiled to WebAssembly.

[Open the live app](https://anki.langningchen.com) · [Documentation](docs/) · [License](LICENSE)

![Anki Web NG](docs/audit/shots/shell/cur-01-main-mock.png)

## Features

- Desktop-style Decks, Browse, Add/Edit, Study, Statistics, Options, Import/Export and Sync.
- Official Anki Rust backend built for `wasm32-wasip1`: FSRS, search, scheduling, syncing and media.
- Fully browser-side runtime: SharedWorker core, IndexedDB profiles, offline MathJax and a plugin API.
- Multi-window / multi-tab, light/dark themes, automatic UI language from the system/browser language (English fallback) and 70+ UI languages driven by official FTL translations.
- Syncs with AnkiWeb or self-hosted sync servers, directly or through a built-in relay.

## Quick Start

Requires Node.js 24+ and pnpm 12+.

```bash
pnpm install
pnpm build
pnpm preview   # http://127.0.0.1:4173
```

The prebuilt `public/anki_core.wasm` is included. To rebuild the Rust core:

```bash
bash core/scripts/build-wasm.sh
```

## Development

```bash
pnpm dev          # Vite dev server (run `pnpm relay` in another terminal for sync)
pnpm typecheck
pnpm test:core
pnpm test:relay
pnpm test:e2e
```

## Documentation

- [Frontend and runtime](docs/frontend.md)
- [Core client and WebAssembly](docs/CORE-CLIENT.md)
- [Sync relay](docs/SYNC-RELAY.md) and [sync client](docs/SYNC-CLIENT.md)
- [Plugins](docs/PLUGINS.md)
- [Cloudflare Workers deployment](docs/CLOUDFLARE.md)
- [QA report](docs/QA-REPORT.md)

## License

This project is licensed under the terms of the [GNU Affero General Public License v3.0 or later](LICENSE). Upstream Anki code and third-party notices are described in [NOTICE](NOTICE).

This project is not affiliated with or endorsed by Anki Software, LLC.
