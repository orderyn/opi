# Releasing Opi

## One-time setup

1. **Signing key:** `bun tauri signer generate -w ~/.tauri/opi.key` (choose a password). **Back up the private key and
   the password outside GitHub**: if they are lost, installed copies can never update again.
2. **Public key:** put the contents of `~/.tauri/opi.key.pub` into `plugins.updater.pubkey` of
   `src-tauri/tauri.conf.json` (the release workflow refuses to run while it holds the placeholder).
3. **Secrets** for the repository: `TAURI_SIGNING_PRIVATE_KEY` (the private key file's content) and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
4. **Public repository:** the repository must be public. The updater downloads without credentials, and a token inside
   the installer would be readable by anyone. The workflow publishes with the built-in `GITHUB_TOKEN`
   (`permissions: contents: write`), so no extra repository, app or token is needed.
5. If the repository or organisation names differ, change the endpoint in `tauri.conf.json`. Do not rename the
   repository after the first release: installed copies would stop finding updates.

## Making a release

```powershell
just release 0.1.1
git push origin master v0.1.1
```

`just release` must run on master with a clean tree. It sets the version in `package.json`, `tauri.conf.json` and
`Cargo.toml`, updates `Cargo.lock`, commits `chore(release): v0.1.1` and tags it. For the first release (`0.1.0`, the
version already in the files) it only tags. It never pushes.

The tag starts `.github/workflows/release.yml` (Windows runner): it checks that the tag, the three versions and the
updater key agree, builds the NSIS setup and the MSI, signs the update, and publishes them with `latest.json` and notes
(the commit subjects since the previous tag) as a release of the repository. Installed copies read
`https://github.com/orderyn/opi/releases/latest/download/latest.json`.

## What the app does with it

- The updater only offers a higher version and only installs what was signed with the update key.
- The NSIS installer runs in `passive` mode: a small progress window, no questions. On Windows it closes Opi and starts
  the new version itself, so **Restart now** only appears where the app keeps running.
- Automatic checks stay silent when they fail or find nothing; only a manual check and a failed install report.

## Done check

Tag `v0.1.0` and see the installer on the releases page. Install it, tag `v0.1.1`, and the installed copy offers the
update, installs it and starts as 0.1.1.
