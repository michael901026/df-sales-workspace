# DF Sales Workspace

A static web app for the Thai Union demand-forecast (DF) process: Sales edit forecast
rows and see a live dashboard; Admin uploads/exports rounds and approves changes.
Hosted on GitHub Pages. No data or secrets live in the site — all data is read and
written to SharePoint lists via Microsoft Graph, using each signed-in user's own
Entra ID permissions. See [`CLAUDE.md`](CLAUDE.md) for the full build brief,
[`docs/FULL_SPEC.md`](docs/FULL_SPEC.md) for detailed requirements, and
[`SECURITY.md`](SECURITY.md) for the security model.

## Development

```
npm install
npm run dev
```

## Build

```
npm run build
```

## Status

See the progress summary at the top of `CLAUDE.md`, and `SETUP_FOR_MICHAEL.md` for the
manual IT/SharePoint/Entra steps.

## Known limitation

Roles, own-row editing and locked months are enforced by the app, not by SharePoint. Someone
with Edit rights on `DF_Rows` could change a row directly in SharePoint. SharePoint's version
history shows who did it.
