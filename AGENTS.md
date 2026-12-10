# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

A Solana vanity address generator: a browser site (Rust/curve25519-dalek compiled to WebAssembly, one Web Worker per core), an HTTP API, a CLI and an MCP server, with an exact Base58 difficulty model, signed proof-of-grind certificates and split-key delegation.

- Homepage: https://solana-vanity.nirholas.workers.dev
- Source: https://github.com/nirholas/solana-vanity
- Primary language: JavaScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/`: the library (Base58 difficulty model, grinders, split-key, proof-of-grind certificates, rarity) and `src/ui/` for the site. `src/wasm/` holds the committed WebAssembly build of `crates/vanity-grinder`; rebuild it with `npm run build:wasm` (needs wasm-pack, see `CONTRIBUTING.md`).
- `index.html`, `rarity.html`, `delegate.html`, `verify.html`, `docs.html`: the five Vite pages. Their canonical, Open Graph and Twitter tags use the live site host.
- `server/`: one Fetch handler (`app.mjs`) shared by the Node server (`index.mjs`) and the Cloudflare Worker (`worker/index.js`), plus the discovery documents. `POST /api/grind` is custodial and stays off unless `ALLOW_SERVER_GRIND=1`.
- `cli/solana-vanity.js` and `mcp/index.js`: the command line and the MCP server (`solana-vanity mcp`).
- `public/`: static files copied into the build (`favicon.svg`, `og.png`).
- `tests/`: `node --test` suites. `docs/`: difficulty model, protocols, deploy guide.
- `wrangler.toml`: Worker config. `html_handling = "none"` is deliberate, so `/docs.html` is served as itself instead of redirecting to `/docs`.
- Never log, print or transmit a secret key from the browser grind path. `SECURITY.md` lists the promises the tests pin.

Tests live in `tests/`. Add or update a test next to the code you change.

## Setup

```bash
npm install
```

## Commands

| Task | Command |
|---|---|
| dev | `npm run dev` |
| start | `npm start` |
| build | `npm run build` |
| test | `npm test` |
| build image | `docker build .` |
| deploy the Worker | `npm run build && npx wrangler deploy` |

Run the test and lint commands above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read `CONTRIBUTING.md` before opening a pull request.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/solana-vanity/issues
- Questions and ideas: https://github.com/nirholas/solana-vanity/discussions
- Security issues: follow `SECURITY.md`, never a public issue.
