# Opi

A small desktop API client for any service that publishes an OpenAPI 3 spec. Opi reads each running service's spec
live, so the endpoints you see are always the ones the service serves now, and you never import or export a collection.

- Browse and search every operation of your services, and send any of them.
- See what changed in a spec the moment it changes.
- Sign in through configurable auth profiles (API key, basic, login request, token exchange).
- Keep requests as plain files you can commit, and a history of what you sent.

Windows 10 and 11. Built with Tauri 2 and React. Design notes: [DESIGN.md](DESIGN.md). Building and releasing:
[docs/development.md](docs/development.md), [docs/releasing.md](docs/releasing.md).

## Install

Download the installer from the [releases page](https://github.com/orderyn/opi/releases) and run it. The installers are
not code-signed yet, so Windows SmartScreen shows "Windows protected your PC": click **More info**, then **Run anyway**.

Opi checks for updates 10 seconds after it starts and every 6 hours. When a new version is out, a banner offers
**View notes** and **Update now**; the installer then restarts Opi on the new version. Updates are verified against
the project's update key. **Settings → About and updates** shows the version and has a switch for the automatic checks
and a **Check for updates** button.

## Environments

An **environment** is a named set of **services** and **auth profiles**. The pencil next to the environment name edits
it, **+** adds one, and the dropdown switches. A first run shows a welcome screen with **New environment**.

- **Service:** a name, a base URL (`https://api.example.com`) and the path of its spec (default `/v3/api-docs`). Opi
  reads `{baseUrl}{specPath}`; the `servers` block inside the spec is ignored.
- **Polling interval:** how often the specs are fetched.
- Each environment keeps its own drafts, responses, history and sign-ins.
- Deleting an environment removes its keychain entries. It does not call the logout request, so a refresh token that a
  login issued stays valid on the server until it expires.

## Live specs

Opi fetches the spec of every service when it starts, when you press refresh, and every polling interval (5 seconds by
default). Polling pauses while the window is hidden or minimised.

Every service in the Explorer has a small sync button next to its name. Click it to switch the automatic sync of that
service off (the icon turns orange): Opi then skips it at start and on every poll, and keeps showing the last spec it
has, from the cache if need be. Click it again to switch the sync on; the service is fetched at once. The **refresh**
button in the sidebar header always fetches every service, whatever its switch says. The choice is remembered per
environment and survives a restart.

| Dot     | Meaning                                                                                       |
| ------- | --------------------------------------------------------------------------------------------- |
| Live    | The last fetch succeeded                                                                      |
| Offline | The fetch failed (refused, timeout, certificate, or a 502/503/504). The last good spec stays |
| No spec | 404 on the spec path                                                                          |
| Error   | The answer is not a usable OpenAPI 3 document, or another HTTP error. The last good spec stays |

- **Change detection:** a changed spec is compared operation by operation (`METHOD + path`): added, removed, and
  changed (parameters, request body or responses). A toast says what changed, new and changed operations get a badge,
  and the sidebar footer opens the full change list.
- **Cache:** the last good spec of each service is kept on disk, so Opi starts with something when the services are
  down. A spec that changed while Opi was closed is reported against the cached one.

## Sending requests

Select an operation and the editor opens above the response (drag the divider to resize).

- **Params:** one row per path, query and header parameter from the spec. A required one left empty is highlighted, but
  the request can still be sent. Extra query parameters and headers can be added by hand.
- **Body:** pre-filled with an example built from the schema. **Reset to example** restores it. It is a JSON editor with
  syntax highlighting and an error marker; the body is sent exactly as typed, even when it is not valid JSON.
- **Auth:** choose which auth profile of the environment goes out, or none. A header you type under Params (for example
  `Authorization`) always wins over the profile's header.
- **Send** or **Ctrl+Enter**. The response shows status, time and size, the body (JSON pretty-printed, read-only) and
  the headers. An RFC 9457 problem answer gets a banner above the body. A binary body offers **Save to file**.
- Each operation keeps its own draft and last response until Opi is closed.

### Form bodies and file uploads

When an operation takes `multipart/form-data` or `application/x-www-form-urlencoded` (and no JSON), the **Body** tab shows one row
per field instead of a text editor. The rows start from the properties of the spec.

- **Multipart:** each row is **Text** or **File**. **Choose file…** opens the system file dialog; pick several files at once
  to get one row per file under the same field name. A part can have its own content type: it starts from the spec's
  `encoding`, and an object-typed field starts as JSON (`application/json`), which is what Spring's `@RequestPart` expects.
  A file is sent with the content type of its extension unless the row says otherwise. Opi builds the body and the boundary
  itself, so a `Content-Type` header typed under Params is ignored for multipart.
- **Urlencoded:** text rows only, sent as `key=value&…`.
- **Empty fields are not sent:** a text row with no value, and a file row with no file, are left out. Files up to 200 MB.
- **Only files you picked can be sent.** The file dialog is opened by Opi's Rust side and the page cannot name a path
  itself, so nothing can make Opi read and upload an arbitrary file. A picked file stays allowed until Opi is closed.
- **Saved requests and history remember a file by its name, never its path.** Opening one shows the name in orange with
  "choose this file again", and the request is sent without that part until you do. Text fields follow the same rules as
  other values: names like `password`, `token` or `api_key` are written empty.
- When the spec offers JSON as well, JSON is used, as before. A raw binary body (`application/octet-stream`) is still a text
  editor.

## Auth profiles

The key button at the bottom of the sidebar opens the auth panel with every profile of the environment. Four kinds:

| Kind           | What you configure                                                                                                                           | What Opi does                                                          |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Token or API key | header name and scheme (`X-Api-Key` with no scheme, or `Authorization` + `Bearer`)                                                          | you paste the value once; it goes to the keychain                      |
| Basic          | user name                                                                                                                                    | asks for the password once (keychain); sends `Authorization: Basic …`  |
| Login request  | a POST path and JSON body with `{{placeholders}}`, where the answer keeps the access token (and refresh token, and expiry), optional refresh and logout requests | shows a form with one field per placeholder, keeps the token, renews it |
| Token exchange | the profile whose token authorises it, a POST path and body                                                                                  | swaps that token for a second one; renewed by asking again             |

- **Placeholders:** `{{name}}` in a body is filled from a form (JSON-escaped). Names that look secret (pass, secret,
  token, key, pin) are password fields and are cleared after sending. `{{refreshToken}}` in the refresh and logout
  bodies is the stored refresh token.
- **Where the values are:** paths into the JSON answer: `access_token`, `data.token`, `items[0].id`; `a|b` tries each
  in turn.
- **Expiry:** from the `exp` claim when the token is a JWT, else the answer's expiry field (seconds), else the token is
  assumed not to expire and is only replaced after a 401. A token with less than 30 seconds left is renewed before a
  request; a 401 renews it once and the request is sent once more.
- **Storage:** access tokens live in memory only. Refresh tokens, pasted tokens and passwords go to the operating system
  keychain (Windows Credential Manager), so restarting Opi keeps you signed in. Editing a profile's kind, or the host
  of the service it talks to, clears its keychain entry.
- **Log out** calls the logout request when the profile has one, then clears the token and the keychain entry even if
  the service did not answer.
- The auth panel warns when a configured path is not a POST operation in the service's live spec.

## Saved requests and history

The sidebar has three tabs: **Explorer**, **Saved** and **History**.

- **Save** (button or Ctrl+S) writes the request as one YAML file, `saved/<service>/<name>.opi.yaml`, in the workspace
  folder: the operation, the auth profile id, parameters, extra query parameters and headers, and the body.
  **Save as…** makes a new one. Pick a workspace folder inside a git repository to commit the files; the default is in
  the app data folder and the gear button opens **Settings** to change it.
- **Nothing secret is saved.** The file holds the profile id, never a token. Values of password, token, secret, API key,
  cookie and `Authorization` fields are written empty, and Opi says so.
- **Matching:** a saved request finds its operation in the live spec by `operationId`, else by method + path, and
  follows renames and moves quietly. One that matches nothing is **orphaned**: it still opens, and **Re-link to
  operation…** points it at another operation.
- **Saved tab actions** (on hover): rename, duplicate, delete, re-link. Files that cannot be read are listed with the
  reason and are never overwritten.
- **History:** the last 200 requests (time, service, method, URL, status, duration). Click one to open it again with the
  same values. Secret fields are blanked, an `Authorization` header is stored as `Bearer ***`, and response bodies are
  never stored. **Clear history** empties the active environment's entries.

## Where Opi keeps things

| What                                   | Where                                                   |
| -------------------------------------- | ------------------------------------------------------- |
| Environments, history                  | `%APPDATA%\io.github.orderyn.opi`                       |
| Saved requests (default)               | `%APPDATA%\io.github.orderyn.opi\workspace`             |
| Spec cache                             | `%LOCALAPPDATA%\io.github.orderyn.opi\specs`            |
| Secrets (tokens, passwords, API keys)  | Windows Credential Manager, service `opi`               |

Opi sends requests only to the services you configured, plus an update check to GitHub. It has no accounts and no
telemetry.

## HTTPS and certificates

Opi always verifies HTTPS certificates against the Windows certificate store, and there is no option to turn that off.
A service behind a local development proxy (Caddy, mkcert, a company CA) works once Windows trusts the proxy's root
certificate.

**"Certificate problem: The signature of the certificate cannot be verified"** means the service's chain ends in a root
that Windows does not trust. It is common with local proxies, and it comes back when the proxy generates a new root, for
example after its data volume is recreated. Import the service's **current** root certificate into **Trusted Root
Certification Authorities** for the current user and remove the old root of the same name. To check the certificate
without Opi:

```powershell
curl.exe --ssl-no-revoke -sS -o NUL -w "%{http_code}" https://your-service.example/v3/api-docs
```

A local development proxy has no revocation endpoint, hence `--ssl-no-revoke`. A refused connection to a closed port
takes about 2 seconds to be reported on Windows.

## Presets

A preset fills in an environment for a known setup. [docs/orderlyn.md](docs/orderlyn.md) describes the Orderlyn local
preset (the welcome screen and the editor both offer it).
