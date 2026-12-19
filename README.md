# Opi

A small desktop API client for any service that publishes an OpenAPI 3 spec. It never goes out of sync with the code:
it reads each running service's spec live instead of storing endpoint definitions. The design is in
[DESIGN.md](DESIGN.md) (the generic-client change is its addendum at the end).

**Status:** phase 5 (saved requests and history) of 6, then made generic. Opi fetches and polls every service's spec,
shows what changed, lets you browse and search the operations, sends any of them, signs in through configurable auth
profiles, and keeps saved requests and a history. Installers and updates come in phase 6.

Opi began as an Orderlyn-only tool and the Orderlyn local setup is still built in as a preset (see "Environments"),
but nothing in the app depends on it.

## Environments

An **environment** is a named set of **services** and **auth profiles**, edited in the app (pencil button next to the
environment name; **+** adds one) and kept in `environments.json` in the app data folder. A first run shows a welcome
screen with **New environment** and **Orderlyn local preset**; the editor also has a button that fills in the preset.

- **Service:** a name, a base URL (`https://api.example.com`) and the path of its spec (default `/v3/api-docs`). Opi
  reads `{baseUrl}{specPath}`; the `servers` block of the spec is ignored.
- **Polling interval:** how often the specs are fetched.
- **Auth profile:** how requests get credentials, see "Auth profiles" below. Secrets are never part of the file.
- The dropdown in the sidebar header switches environment. Each environment keeps its own drafts, responses, history and
  sign-ins. Saved requests belong to the workspace folder and are matched to a service by its id, so a saved request for a
  service the active environment does not have shows as "spec not loaded", not as orphaned.
- Deleting an environment removes its keychain entries. It does not call the logout request, so a refresh token that was
  issued by a login stays valid on the server until it expires.

## Sending requests

Select an operation and the editor opens above the response (drag the divider to resize).

- **Params**: one row per path, query and header parameter from the spec. A required one left empty is highlighted, but
  the request can still be sent (an empty path parameter stays as `{name}` in the URL). Extra query parameters and
  headers can be added by hand.
- **Body**: pre-filled with an example built from the schema (required properties plus optional ones, enums take their
  first value). **Reset to example** restores it. It is a JSON editor with syntax highlighting and a parse error marker;
  the body is sent exactly as typed, even when it is not valid JSON.
- **Auth**: choose which auth profile of the environment goes out, or none; see "Auth profiles" below. A header you
  type under Params (for example `Authorization`) always wins over the profile's header. New requests start with the
  environment's first profile.
- **Send** or **Ctrl+Enter**. The response shows status, time and size, the body (JSON pretty-printed, read-only) and
  the headers. An RFC 9457 problem answer (`status` plus `type`, `title`, `detail`, and the usual extras `code`, `errors`,
  `requestId`) gets a banner above the body. A binary
  body offers **Save to file**; the save dialog is opened by Rust, so the page can only suggest a file name.
- Each operation keeps its own draft and last response until Opi is closed.

## Saved requests and history

The sidebar has three tabs: **Explorer**, **Saved** and **History**.

- **Save** (button or Ctrl+S) writes the request as one YAML file, `saved/<service>/<name>.opi.yaml`, in the workspace
  folder: name, service, the operation (`operationId`, method, path), the auth profile id (`none` when missing), parameters, extra query parameters
  and headers, and the body. When the request came from a saved one, Save writes over it; **Save as…** makes a new one.
  The same request shows in the Saved tab and under its operation in the Explorer.
- **Nothing secret is saved.** The file holds the profile id, never a token. Values of password, token, secret, API key,
  cookie and `Authorization` fields (in the body, parameters and headers) are written empty, and Opi says so.
- **Matching** against the live spec: by `operationId` in the same service, else by method + path. If the
  `operationId` changed but method + path still match (or the path moved but the `operationId` is the same), the file is
  updated quietly. springdoc's numbering (`getX_1`) does not break a match: method + path wins then.
  A request that matches nothing is **orphaned** (red): it still opens and shows what it holds, and **Re-link to
  operation…** points it at another operation of the service. While a service's spec is not loaded, its saved requests
  are neither matched nor called orphaned.
- **Saved tab actions** (on hover): rename (the file is renamed too), duplicate, delete (with confirmation), re-link.
  Files that cannot be read are listed as unreadable with the reason, and are never overwritten.
- **Workspace folder:** the gear button at the top of the sidebar opens Settings. The default is
  `%APPDATA%\io.github.orderyn.opi\workspace` (the folder is named after the app identifier); pick a folder inside a git repository to commit the files. Opi reads and
  writes only `<workspace>/saved/*.opi.yaml` (checked in Rust, no `..`, no other folders). Changing the folder loads the
  requests of the new one; existing files are not moved.
- **History:** the last 200 requests (time, service, method, URL, status, duration), in `history.json` in the app data
  folder. Click one to open it again with the same values. Passwords, tokens and secret fields are blanked and an
  `Authorization` header is stored as `Bearer ***`. Response bodies are never stored. The History tab shows the active
  environment's requests; **Clear history** empties those only.

## Auth profiles

The key button at the bottom of the sidebar opens the auth panel with every profile of the environment. A request picks
one on its Auth tab. Four kinds:

| Kind | What you configure | What Opi does |
|---|---|---|
| Token or API key | header name and scheme (`X-Api-Key` with no scheme, or `Authorization` + `Bearer`) | you paste the value once; it goes to the keychain |
| Basic | user name | asks for the password once (keychain); sends `Authorization: Basic …` |
| Login request | a POST path and JSON body with `{{placeholders}}`, where the answer keeps the access token (and refresh token, and expiry), optional refresh and logout requests | shows a form with one field per placeholder, keeps the token, renews it |
| Token exchange | the profile whose token authorises it, a POST path and body | swaps that token for a second one (for example one scoped to a tenant); renewed by asking again |

- **Placeholders:** `{{name}}` in a body is filled from the form (JSON-escaped). Names that look secret (pass, secret,
  token, key, pin) are password fields and are cleared after sending; nothing typed into a form is stored, except that an
  exchange remembers its non-secret fields to renew itself. `{{refreshToken}}` in the refresh and logout bodies is the
  stored refresh token.
- **Where the values are:** paths into the JSON answer: `access_token`, `data.token`, `items[0].id`; `a|b` tries each in
  turn (the Orderlyn preset uses `access_token|accessToken`).
- **Expiry:** from the `exp` claim when the token is a JWT, else the answer's expiry field (seconds), else the token is
  assumed not to expire and is only replaced after a 401. A token with less than 30 seconds left is renewed before a
  request; a 401 renews it once and the request is sent once more. Without a refresh request the token simply ends: Opi
  says "<profile> session expired, log in again".
- **Storage:** access tokens live in memory only. Refresh tokens, pasted tokens and passwords go to the operating system
  keychain (Windows Credential Manager, target `<environmentId>:<profileId>.opi`) through the Rust `tokens_*` commands,
  so restarting Opi keeps you signed in: at start a saved refresh token is exchanged for a new access token. Exchanged
  tokens are not saved. Editing a profile's kind, or the host of the service it talks to, clears its keychain entry.
- **Errors:** a failed auth call shows the problem answer's `detail`/`title` and field errors (RFC 9457). A refresh that the
  service rejects (400, 401, 403) ends the session; one that cannot be reached keeps it.
- **Log out** calls the logout request when the profile has one, then clears the token and the keychain entry even if the
  service did not answer.
- The auth panel warns when a configured path is not a POST operation in the service's live spec.

### The Orderlyn preset

`Orderlyn local`: the five services on `https://orderlyn.<service>.localhost`, a **User** login (`/api/v1/auth/login`,
refresh and logout next to it, body `{ "email": "{{email}}", "rawPassword": "{{password}}" }`) and a **Vendor** exchange
(`/api/v1/auth/vendor/session`, `{{vendorId}}`, authorised by User). The services answer in snake_case
(`access_token`, `refresh_token`) although their spec says camelCase; the preset's paths accept both. The vendor token has
no refresh token and needs an active vendor the user is a member of.

## Live specs

For the active environment Opi fetches `{baseUrl}{specPath}` of every service when it starts,
when you press refresh, and every polling interval (5 seconds by default). Polling pauses while the window is hidden or minimised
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
  (`%LOCALAPPDATA%\io.github.orderyn.opi\specs\<environment>\<service>.json`), so Opi starts with something when the services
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
normal browser shows the UI, but every request then reports "Not running inside Opi", because every HTTP call goes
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

### "Certificate problem: The signature of the certificate cannot be verified" (Orderlyn local setup)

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
- Rust: `cargo test --manifest-path src-tauri/Cargo.toml` uses a local test server. The tests marked `#[ignore]` need
  the local stack running (the phase 1 done check) or the real OS keychain
  (`tokens::round_trip_through_the_real_keychain`); run them with `-- --ignored`.

## Releases and updates

**Status: built, not yet published.** The code, the workflow and the scripts are in place; the owner steps below
(signing key, releases repository, secrets) are what is left before tagging `v0.1.0`.

### What users see

- A banner "Opi {version} is available" with **View notes** and **Update now**; a progress bar while downloading; then the
  installer takes over. On Windows the installer closes Opi and starts the new version itself (`installMode: passive`:
  a small progress window, no questions). Where the app can keep running after the install, the banner offers
  **Restart now**.
- The first check is 10 seconds after start, then every 6 hours. **Settings → About and updates** has the version, the
  commit and build date, a switch for the automatic checks (on by default) and **Check for updates**. Only a manual check
  says "You're on the latest version" or reports an error; the automatic ones stay silent (being offline is normal).
- The updater only offers a higher version and only installs what was signed with the project's update key.
- **First install:** the installers are not code-signed, so Windows SmartScreen shows "Windows protected your PC".
  Click **More info**, then **Run anyway**. Updates that Opi installs itself are verified by the update signature, not
  by SmartScreen.

### One-time setup (owner)

1. **Signing key:** `bun tauri signer generate -w ~/.tauri/opi.key` (choose a password). **Back up the private key and
   the password outside GitHub**: if they are lost, installed copies can never update again.
2. **Public key:** put the contents of `~/.tauri/opi.key.pub` into `plugins.updater.pubkey` of
   `src-tauri/tauri.conf.json` (the release workflow refuses to run while it holds the placeholder).
3. **Secrets** for `orderyn/opi`: `TAURI_SIGNING_PRIVATE_KEY` (the private key file's content) and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
4. **Public repository:** `orderyn/opi` must be public. The updater downloads without credentials, and a token inside
   the installer would be readable by anyone. The workflow publishes with the built-in `GITHUB_TOKEN`
   (`permissions: contents: write`), so no extra repository, app or token is needed.
5. If the repository or organisation names differ, change the endpoint in `tauri.conf.json`.

### Making a release

```powershell
just release 0.1.1
git push origin master v0.1.1
```

`just release` must run on master with a clean tree. It sets the version in `package.json`, `tauri.conf.json` and
`Cargo.toml`, updates `Cargo.lock`, commits `chore(release): v0.1.1` and tags it. For the first release (`0.1.0`, the
version already in the files) it only tags. It never pushes.

The tag starts `release.yml` (Windows runner): it checks that the tag, the three versions and the updater key agree,
builds the NSIS setup and the MSI, signs the update, and publishes them with `latest.json` and notes (the commit subjects
since the previous tag) as a release of `orderyn/opi`. Installed copies read
`https://github.com/orderyn/opi/releases/latest/download/latest.json`. `just build` makes unsigned local
installers without update files.

Done check: tag `v0.1.0` and see the installer on the releases page; install it, tag `v0.1.1`, and the installed copy
offers the update, installs it and starts as 0.1.1.

### Build details

- `bundle.createUpdaterArtifacts` is on, so `tauri build` needs `TAURI_SIGNING_PRIVATE_KEY` (CI has it; `just build`
  switches the artifacts off).
- The commit and build date shown in About come from `OPI_COMMIT` and `OPI_BUILD_DATE` (CI sets the commit), else from
  git and today's date.
- The updater plugin brings rustls into the build for its own downloads. Opi's HTTP client to the services is pinned to the
  operating system's certificate store (`tls_backend_native`), so Caddy's local CA keeps working.
