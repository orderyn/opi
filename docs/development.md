# Developing Opi

## Setup

You need [bun](https://bun.sh), [Rust](https://rustup.rs) (stable), [just](https://just.systems), and the WebView2
runtime (already on Windows 11).

```powershell
just install     # bun install --frozen-lockfile
just dev         # opens the Opi window with hot reload
just check       # prettier, eslint, tsc, vitest
just check-rust  # rustfmt, clippy, cargo test
just build       # unsigned local installers, without update files
```

`just dev` runs the Vite dev server on port 1420 and the Tauri shell around it. Opening `http://localhost:1420` in a
normal browser shows the UI, but every request then reports "Not running inside Opi", because every HTTP call goes
through a Rust command and not through `fetch`.

## Tests

- Frontend: `bun run test` (vitest).
- Rust: `cargo test --manifest-path src-tauri/Cargo.toml` uses a local test server. The tests marked `#[ignore]` need a
  local stack running or the real OS keychain (`tokens::round_trip_through_the_real_keychain`); run them with
  `-- --ignored`.

## Window

The native title bar is off (`decorations: false` in `tauri.conf.json`); [app-bar.tsx](../src/components/app-bar.tsx)
draws the bar and the minimize / maximize / close buttons. The empty part of the bar is the drag handle
(`data-tauri-drag-region`, double-click maximizes), and the window permissions it needs are listed in
`src-tauri/capabilities/default.json`. Windows 11's snap-layout flyout on the maximize button is not available with
hand-drawn buttons.

## HTTP and TLS

All calls to a service go through the Rust `http_send` command ([http.rs](../src-tauri/src/http.rs)): no CORS, real
headers and timings, no URL allow-list.

- TLS uses the operating system's certificate store (Schannel on Windows, `tls_backend_native`). The updater plugin
  brings rustls into the build for its own downloads, so the backend is pinned explicitly; without the pin, a local CA
  that Windows trusts could stop working.
- `*.localhost` names resolve to 127.0.0.1 through the Windows resolver, so no resolver override is needed. If that ever
  stops working, the place to add one is `HttpState::new`.

## Secrets

Rust `tokens_*` commands ([tokens.rs](../src-tauri/src/tokens.rs)) store refresh tokens, pasted tokens and passwords in
the Windows Credential Manager under the service `opi`, with the account `<environmentId>:<profileId>`. Access tokens
are never stored.

## File uploads

Multipart bodies are built in Rust ([http.rs](../src-tauri/src/http.rs), reqwest's `multipart` feature) so the boundary is
right and file bytes never pass through the page. The page may only send files that the user picked in the native dialog
this session: `upload_pick` ([upload.rs](../src-tauri/src/upload.rs)) opens the dialog and adds the chosen paths to
`UploadGrants` (managed state), and `http_send` refuses any file part whose path is not in that set (200 MB limit, read in
a blocking task). A `content-type` header is dropped for multipart because reqwest adds its own with the boundary.
Urlencoded bodies are plain text built in `draft.ts`.

## The OpenAPI parser

`src/lib/openapi/` uses `@scalar/openapi-parser`, only its `dereference` (it resolves `#/components/...` refs and
handles cycles). Two things to know:

- Its `validate` is not used: it compiles schemas at runtime with `new Function`, which the app's strict CSP forbids.
  `parseSpec` makes the few structural checks Opi needs ("is this an OpenAPI 3 document?") itself.
- `ajv@8` is a direct dependency only so the package can load: ESLint hoists `ajv@6`, and the parser's validator
  imports `ajv@8` at load time. Remove it if a later parser release stops needing it.

The parser stays behind `parseSpec` in `src/lib/openapi/parse.ts`, so it can be swapped.

## Build details

- `bundle.createUpdaterArtifacts` is on, so `tauri build` needs `TAURI_SIGNING_PRIVATE_KEY` (CI has it; `just build`
  uses `tauri.local.conf.json` to switch the artifacts off).
- The commit and build date shown in **About** come from `OPI_COMMIT` and `OPI_BUILD_DATE` (CI sets the commit), else
  from git and today's date.

Releasing is described in [releasing.md](releasing.md).
