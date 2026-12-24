# CLAUDE.md: DF Sales Workspace (read this first)

## Progress so far (updated 2026-12-24 — read before starting any work)
All 7 steps below are built. Nothing in "Your job" needs doing again unless
Michael asks for a change. Check `git log --oneline` for the exact commits; the
short version:
1. Scaffold — done.
2. Logic ported to TypeScript, tested against the real DF12 files — done. (A
   Bangkok-time month-lock bug found after this step was fixed later.)
3. Masters workbook built — done.
4. Local-demo UI (dashboard, grid, review, dialogs, exports) — done, smoke-tested.
5. Sign-in (MSAL/Entra) + SharePoint/Graph provider — done. The first version could
   not have worked against real Graph and was rewritten on 2026-12-24 (save, publish,
   resume, conflict dialog, list script). It is tested against a simulated SharePoint
   in `tests/graph-mock/` but **not yet against a real tenant** (none exists yet).
   See `SETUP_FOR_MICHAEL.md` §7. Known gap: two people adding a new item at the
   same moment can both get the same temp code (e.g. `NEW-0001`).
6. Deploy — done and **live** at https://michael901026.github.io/df-sales-workspace/
   (GitHub Pages via GitHub Actions). The repo is now **public** (required for free
   GitHub Pages on a personal account) — safe, since the app holds no data/secrets.
7. Hand-off doc `SETUP_FOR_MICHAEL.md` — written, kept current.

**What's actually left is all manual** (Michael/IT, not Claude) — see
`SETUP_FOR_MICHAEL.md`: Group Digital approval, the Entra app registration,
creating the SharePoint site and running `scripts/create-lists.ps1`, filling in
`public/config.json` and the `DF_Users` list, then a real-world test of the
SharePoint path once that site exists. If picking this up fresh: don't redo
earlier phases, read `SETUP_FOR_MICHAEL.md` for exactly what's pending, and ask
Michael rather than assuming what's done if anything here looks stale.

## What we want
A web app where Sales edit the demand forecast (DF) online and see the dashboard update immediately.
- **Admin (Michael)** uploads the regional DF Excel files once per round.
- **Sales** edit their own rows in tons, cartons, or cans (the other units update automatically), fix wrong PICs, and add missing rows or new material codes. PIC changes and new rows go to the admin for approval.
- **Dashboard** on the same screen: tons/cartons/cans by month, species, can size/packaging, **oil type**, style, PIC, zone, customer, and BU.
- **Admin exports** the edited DF files, a Power BI table, and the change log.

**This app already exists as a working prototype:** `reference/v2-demo/DF_Sales_Workspace_v2.html`. Open it in a browser. Its code is split into modules in `reference/v2-source/js/`. **Rebuild this app as a proper project with the same behaviour. Don't invent new business logic.**

## How we host it
- A static site (HTML/JS/CSS) on **GitHub Pages**, built and deployed with GitHub Actions.
- Users sign in with their **Thai Union Microsoft account** (MSAL, Entra ID, auth code + PKCE).
- All data lives in **SharePoint lists** and is read and written through Microsoft Graph with **the user's own permissions**. The website contains **no data and no secrets**, so a public URL is safe.
- The 6 lists: `DF_Rows`, `DF_ChangeLog`, `DF_Materials`, `DF_PicOverrides`, `DF_Users`, `DF_Settings`. Columns are in `reference/v2-source/js/providers__sharepoint.js` and `reference/docs/DF_Workspace_v2_Setup_Guide.docx` §6.
- Keep a **local demo mode** (browser storage, no sign-in) so the app can be tested before SharePoint exists.

## Safety rules (non-negotiable)
1. **Never commit** anything in `reference/` or `local-samples/`, any `.xlsx`/`.csv`, real names or emails, or any password, secret, or token. `.gitignore` already blocks these. Check it before the first `git add`.
2. The app needs **no client secret**. Only the Tenant ID, Client ID, and site URL go in `public/config.json`. These are not secrets.
3. Add gitleaks (pre-commit hook and CI), plus a CI check that fails if any data file is tracked.
4. Store tokens in sessionStorage only. Use a strict CSP. No CDNs at runtime. Treat cell values as untrusted text (no `innerHTML` with data). Guard exports against formula injection.

## What's in this folder
| Path | What it is |
|---|---|
| `reference/v2-demo/DF_Sales_Workspace_v2.html` | The working prototype to rebuild |
| `reference/v2-source/js/` | The prototype's code: the parser, the unit conversion, the rules, the SharePoint provider, the UI |
| `reference/df-html-generator/SO_Template_Converter_v6.html` | The current DF generator (SAP ➜ SO_Template ➜ DF_Complete ➜ Region Splitter). It produces the DF12 files. Read it to match the formats exactly; **don't change it** |
| `reference/docs/` | Setup guide (list columns, Entra and SharePoint setup) |
| `local-samples/DF12_*.xlsx` (4) | Real DF12 round: AMEA, AMER, EUROPE, Loins. The files to upload and the test data |
| `local-samples/Customer_Material_Master.xlsx` | NW, pack size, packing type (Ambient sheet); Loins attributes (Loins sheet) |
| `local-samples/PIC_For_HTML.xlsx` | PIC mapping: Zone + Buyer + Ship-to name + BU → Sales PIC |
| `local-samples/2027_BG_For_DF_HTML.xlsx` | Budget/forecast input used by the generator |
| `local-samples/masters/Material_Code_Structure.xlsx` | **Official decoding of the 18-character material code**, one sheet per segment: Code1 type, Code2 base (A/B fish can/non-can, C/D non-fish), Code3-4 species/source, Code5 style, **Code6-8 = oil/medium (this is the official oil-code map)**, Code9-11 can size with NW/DW. Sheets are split by business group (`_AB`, `_CD`, `_KL`). Ignore the `__PowerAppsId__` column |
| `docs/FULL_SPEC.md` | Detailed requirements and acceptance tests. Use it when you need detail |

## Your job, in order (stop and report after each step)
1. **Set up:** repo structure (Vite + TypeScript), `.gitignore` check, gitleaks, CI.
2. **Port the logic** from `reference/v2-source/js/` (units, rules, parser, oil, masters, store, exporter) to TypeScript, with tests. Using the DF12 files in `local-samples/`, the 2027 totals must match `local-samples/expected-totals.json` (AMER also gives 8 `#REF!` warnings). Never write real totals in a tracked file: the repo is public.
3. **Build the masters yourself:** create `local-samples/masters/DF_Masters.xlsx` (sheets: Materials, PIC Overrides, Oil Codes, PICs, Users) from `Customer_Material_Master.xlsx`, `PIC_For_HTML.xlsx`, and `Material_Code_Structure.xlsx`. Use the Code6-8 sheets as the **official oil map** (Source = Official), choosing the sheet by the code's 2nd character (A/B → `_AB`, C/D → `_CD`, K/L → `_KL`). Use the Code3-4, Code5, and Code9-11 sheets to decode species, style, and can size. Report how many rows still have oil type N/A after this (before, about 490). `PIC_For_HTML.xlsx` assigns PICs by Buyer + Ship-to + BU, so support that match. Leave Users emails blank for Michael to fill in.
4. **Build the UI** in local demo mode, the same as the prototype: dashboard + grid, filters, unit toggle, paste from Excel, PIC change, add row / new code, review, data health, change log, exports.
5. **Add sign-in and SharePoint:** MSAL + Graph provider. Write `scripts/create-lists.ps1` to create the 6 lists. Handle conflicts so a user's edit is never silently lost.
6. **Deploy:** GitHub Actions workflow to GitHub Pages.
7. **Hand-off:** write `SETUP_FOR_MICHAEL.md`, a short checklist of the things only Michael or IT can do (below), with exact click paths.

## What only Michael / IT can do (Claude can't)
- Get IT/Group Digital approval to host on GitHub Pages.
- Create the GitHub repo, turn on Pages (source: GitHub Actions), secret scanning, and branch protection.
- **Entra app registration (IT):** single-page app, single tenant, redirect URI = the Pages URL, permissions `User.Read` + `Sites.Selected` (or what IT allows), admin consent, "Assignment required = Yes". Then give Claude the Tenant ID and Client ID.
- Create the private SharePoint site and run `scripts/create-lists.ps1` as site owner, set permissions by group (Admins / Sales / Viewers).
- Fill in user emails and roles in the Users sheet.
- Test sign-in with real accounts and run the pilot.

## Business defaults (use these unless Michael says otherwise)
- Store quantities in tons. Tons = Cartons × NW × Pack / 1,000,000; Cans = Cartons × Pack. Rows without NW/pack are tons-only.
- The current month and earlier are locked (Bangkok time, UTC+7). Sales edit their own rows only, for Forecast priority.
- New codes not in the master get temp codes `NEW-0001`… and are marked Unverified until the admin maps them.
- Duplicate key: Region + Year + Customer + Ship-to + Factory + Material + Priority.
