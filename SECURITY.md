# Security model

This site is a shell: it ships no data and no secrets. All forecast data lives in
SharePoint lists, read and written through Microsoft Graph using the signed-in
user's own permissions. Finding the URL without SharePoint access gets you nothing.

- Auth: `@azure/msal-browser`, auth code + PKCE, single-tenant Entra app, SPA platform,
  no client secret.
- Tokens live in `sessionStorage` only; never `localStorage`, never logged.
- `public/config.json` holds only public-safe values (tenant ID, client ID, site URL,
  list names) — documented as non-secret.
- Strict CSP, no inline scripts, no `eval`, no CDNs at runtime (all dependencies bundled).
- `reference/` and `local-samples/` (real DF workbooks and masters) are git-ignored and
  must never be committed. CI fails the build if any `.xlsx`/`.xls`/`.csv` file is tracked.
- gitleaks runs as a pre-commit hook and in CI.

## Known limitation

A user with Edit rights on `DF_Rows` in SharePoint could change rows directly there,
bypassing the app's own role/own-row/locked-month checks. SharePoint versioning and
`DF_ChangeLog` make such changes traceable after the fact. If strict row-level
enforcement is required, move to Dataverse or a Power Automate approval path.

## Reporting an issue

Contact the repository owner directly; do not open a public issue for a security
vulnerability.
