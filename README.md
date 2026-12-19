# Opi

A small desktop API client for the Orderlyn services. It never goes out of sync with the code: it reads each running
service's OpenAPI spec live instead of storing endpoint definitions. The design is in [DESIGN.md](DESIGN.md).

**Status:** phase 2 (live specs) of 6. Opi fetches and polls every service's spec, shows what changed, and lets you
browse and search the operations. The request editor, login, saved requests and updates come in later phases.

## Live specs

For the active environment (Local only for now) Opi fetches `{baseUrl}/v3/api-docs` of every service when it starts,
when you press refresh, and every `pollIntervalSeconds` (5). Polling pauses while the window is hidden or minimised
and refreshes once when it is shown again.

| Dot | Meaning |
|---|---|
| Live | The last fetch succeeded |
| Offline | The fetch failed (refused, timeout, certificate, or a 502/503/504 from Caddy). The last good spec stays, marked "stale since hh:mm" |
| No spec | 404 on the spec path |
| Error | The answer is not a usable OpenAPI 3 document, or another HTTP error. The last good spec stays |

- **Change detection:** the raw body is hashed (SHA-256); the same hash means nothing is parsed. A new hash is parsed and
  diffed per operation (`METHOD + path template`): added, removed, and changed (parameters, request body or responses,
  compared as normalised JSON, so a different key order is not a change). A toast says what changed, new and changed
  operations get a badge for the session, and the sidebar footer opens the full change list.
- **Cache:** the last good spec of each service is kept in the app cache folder
  (`%LOCALAPPDATA%\dev.orderlyn.opi\specs\<environment>\<service>.json`), so Opi starts with something when the services
  are down. A spec that changed while Opi was closed is reported against the cached one.
- **`servers` in the spec is ignored.** springdoc writes `http://orderlyn.auth.localhost` there; Opi always uses the
  environment's base URL.

### The parser

`lib/openapi/` uses `@scalar/openapi-parser`, only its `dereference` (it resolves springdoc's `#/components/...` refs
and handles cycles). Checked against the real auth-service 3.1 spec, which is checked in at
`src/test/fixtures/auth-service.openapi.json`. Two things to know:

- Its `validate` is not used: it compiles schemas at runtime with `new Function`, which the app's strict CSP forbids.
  `parseSpec` makes the few structural checks Opi needs ("is this an OpenAPI 3 document?") itself.
- `ajv@8` is a direct dependency only so the package can load: ESLint hoists `ajv@6`, and the parser's validator
  imports `ajv@8` at load time. Remove it if a later parser release stops needing it.

The parser stays behind `parseSpec` in `lib/openapi/parse.ts`, so it can be swapped.

## Dev setup

You need [bun](https://bun.sh), [Rust](https://rustup.rs) (stable), [just](https://just.systems), and the WebView2
runtime (already on Windows 11).

```powershell
just install   # bun install --frozen-lockfile
just dev       # opens the Opi window with hot reload
just check     # prettier, eslint, tsc, vitest
just check-rust  # rustfmt, clippy, cargo test
```

`just dev` runs the Vite dev server on port 1420 and the Tauri shell around it. Opening `http://localhost:1420` in a
normal browser shows the UI, but the Ping button then reports "Not running inside Opi", because every HTTP call goes
through a Rust command and not through `fetch`.

## Window

The native title bar is off (`decorations: false` in `tauri.conf.json`); [app-bar.tsx](src/components/app-bar.tsx) draws
the bar and the minimize / maximize / close buttons. The empty part of the bar is the drag handle
(`data-tauri-drag-region`, double-click maximizes), and the window permissions it needs are listed in
`capabilities/default.json`. Windows 11's snap-layout flyout on the maximize button is not available with hand-drawn
buttons. Dragging, edge resizing and double-click maximize were checked by hand on Windows 11.

## HTTP and TLS

All calls to a service go through the Rust `http_send` command ([src-tauri/src/http.rs](src-tauri/src/http.rs)):
no CORS, real headers and timings, no URL allow-list.

- **TLS uses the operating system's certificate store** (Schannel on Windows), so Caddy's local CA works once Windows
  trusts it. There is no option to turn certificate verification off.
- **`*.localhost` names** resolve to 127.0.0.1 through the Windows resolver, so no resolver override is needed. If that
  ever stops working, the place to add one is `HttpState::new`.
- A refused connection to a closed port takes about 2 seconds to be reported on Windows (the OS retries the SYN).

### "Certificate problem: The signature of the certificate cannot be verified"

Caddy's local CA is regenerated when its data volume is recreated, and Windows then still trusts the old root. The
current root is exported to `src/deployment/mapping/caddy/ca/root.crt`. Import it into the **Trusted Root
Certification Authorities** store of the current user and remove the old "Caddy Local Authority - 2026 ECC Root"
entry. To check the setup without Opi:

```powershell
curl.exe -sS -o NUL -w "%{http_code}" https://orderlyn.auth.localhost/v3/api-docs
```

It must print `200`. Then `cargo test --manifest-path src-tauri/Cargo.toml -- --ignored` runs the same check through
Opi's own client.

## Tests

- Frontend: `bun run test` (vitest).
- Rust: `cargo test --manifest-path src-tauri/Cargo.toml` uses a local test server. The one test marked `#[ignore]`
  needs the local stack running and is the phase 1 done check.

## Releases and updates

Not set up yet (phase 6). Installers will not be code-signed in v1, so Windows SmartScreen shows "Windows protected
your PC" on the first install; "More info" then "Run anyway" passes it.
