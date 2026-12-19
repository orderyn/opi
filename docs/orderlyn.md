# The Orderlyn local preset

Opi began as an Orderlyn-only tool. The Orderlyn local setup is still built in as a preset: the welcome screen has an
**Orderlyn local preset** button, and the environment editor has one that fills in the same values. Nothing else in
the app depends on it.

## What it contains

`Orderlyn local`: the five services on `https://orderlyn.<service>.localhost`, plus two auth profiles.

- **User:** a login request, `/api/v1/auth/login`, with refresh and logout next to it. Body:
  `{ "email": "{{email}}", "rawPassword": "{{password}}" }`.
- **Vendor:** a token exchange, `/api/v1/auth/vendor/session`, body with `{{vendorId}}`, authorised by User.

The services answer in snake_case (`access_token`, `refresh_token`) although their spec says camelCase, so the preset's
paths accept both (`access_token|accessToken`). The vendor token has no refresh token and needs an active vendor that
the user is a member of.

The spec's `servers` block says `http://orderlyn.auth.localhost`; Opi ignores it and always uses the environment's
base URL.

## Certificate problem after recreating Caddy's volume

Caddy's local CA is regenerated when its data volume is recreated, and Windows then still trusts the old root. The
current root is exported to `src/deployment/mapping/caddy/ca/root.crt`. Import it into the **Trusted Root Certification
Authorities** store of the current user and remove the old "Caddy Local Authority - 2026 ECC Root" entry. To check
without Opi:

```powershell
curl.exe --ssl-no-revoke -sS -o NUL -w "%{http_code}" https://orderlyn.auth.localhost/v3/api-docs
```

It must print `200`. Then `cargo test --manifest-path src-tauri/Cargo.toml -- --ignored` runs the same check through
Opi's own client.
