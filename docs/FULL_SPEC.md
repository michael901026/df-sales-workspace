# DF Sales Workspace: Build & Deployment Spec (GitHub Pages + SharePoint, secure)

> **Who this is for:** Claude Code (the implementing agent) and Michael (owner).
> **Target:** a static web app (HTML/JS/CSS) hosted on **GitHub Pages**. Users sign in with their **Thai Union Microsoft account** (Entra ID, MSAL), and all data is read and written in **SharePoint lists** through **Microsoft Graph**, using **that user's own permissions**.
> **Security principle:** the website is a *shell*. It contains **no data and no secrets**. SharePoint permissions protect the data. Anyone who finds the URL but has no access gets nothing.
> **Reference implementation:** `reference/v2-demo/DF_Sales_Workspace_v2.html` (the tested v2 prototype, **already included in this kit**) and its source split into modules under `reference/v2-source/js/`. See PART 0 for where every file is. Reuse its logic. This spec adds the security hardening and deployment.

---

## PART 0: Input files: where they are and how to give them to Claude Code

Claude Code **cannot open OneDrive or SharePoint**. Michael must download each file below and copy it into the local project folder. The whole `reference/` folder and `local-samples/` folder are **git-ignored** and must never be pushed.


### 0.0 Kit status (what is already in this folder)
| Path | Included? |
|---|---|
| `reference/v2-demo/DF_Sales_Workspace_v2.html` | ✅ **The HTML we're rebuilding.** Open it in a browser to see the UI |
| `reference/v2-source/js/*.js`, `styles.css` | ✅ The same code, split into modules (source of truth for logic). The original project zip and tests weren't recoverable, so rebuild the tests from PART F |
| `reference/docs/DF_Workspace_v2_Setup_Guide.docx` | ✅ |
| `reference/v1-demo/DF_Sales_Workspace_Demo.html` | ✅ Old version, for layout reference only |
| `local-samples/2027_BG_For_DF_HTML.xlsx`, `PIC_For_HTML.xlsx`, `Customer_Material_Master.xlsx` | ✅ Real data (git-ignored) |
| `local-samples/DF12_*.xlsx` (4 files) | ❌ Michael must add them. PART F totals need them |
| `reference/df-html-generator/` | ❌ Optional: copy of OneDrive `Pipeline_APP/DF_HTML` |

The 0.1 table below is the full inventory. Where it mentions `DF_Workspace_v2_project.zip` / `reference/v2-project/`, use `reference/v2-source/` instead.

### 0.1 File inventory

| # | File | Where it is today (Michael's OneDrive) | What it is | Copy to |
|---|---|---|---|---|
| 1 | `DF_Sales_Workspace_v2.html` | OneDrive (`DF_Sales_Workspace_v2.html`, updated 23 Dec 2026) | Single-file v2 demo. **This is the HTML Claude Code should rebuild.** Use it as the visual and behaviour reference | `reference/v2-demo/` |
| 2 | `DF_Workspace_v2_project.zip` | Downloaded from the Copilot chat (not found in OneDrive; save a copy there) | Full v2 source: `src/js/*`, tests, `build.py`, README. **Source of truth for business logic** | Unzip into `reference/v2-project/` |
| 3 | `DF_Workspace_v2_Setup_Guide.docx` | OneDrive (`DF_Workspace_v2_Setup_Guide.docx`) | List schemas (§6), Entra, hosting, go-live | `reference/docs/` (save as PDF or MD too, so it's easy to read) |
| 4 | `DF_Sales_Workspace_Demo.html` | OneDrive (earlier v1 demo) | **Older version. For layout comparison only; don't port the logic from it** | `reference/v1-demo/` (optional) |
| 5 | **`DF_HTML` folder** (the current DF generator tool) | OneDrive → `Documents/Pipeline_APP/DF_HTML` | The existing HTML tool that **produces** the DF12 regional workbooks. It explains how the source columns, regions, and file layouts are created | `reference/df-html-generator/` |
| 6 | `2027_BG_For_DF_HTML.xlsx` | OneDrive (input used by the DF_HTML tool) | Input to the generator. Columns: Sales PIC, Priority, Zone, End Destination, Factory, Customer Code, Buyer, Ship-to code/name, Material Code/Description, NW, Pack Size, BU, Jan-27…Dec-27 | `local-samples/` (real data, never committed) |
| 7 | `DF12_Complete_AMEA_1123_new.xlsx` | Michael's PC / OneDrive | Real DF12 output, carton-native | `local-samples/` |
| 8 | `DF12_Complete_AMER_1123.xlsx` | Same | Carton-native; has 8 `#REF!` cells | `local-samples/` |
| 9 | `DF12_Complete_EUROPE_1123.xlsx` | Same | Tons-native | `local-samples/` |
| 10 | `DF12_Loins_1126.xlsx` | Same | Tons-native | `local-samples/` |
| 11 | This spec, `DF_Workspace_GitHubPages_Build_Spec.md` | – | Instructions | Project root (it's safe to commit; it has no data) |
| 12 | Oil-code map, material master, `DF_Users` list (when ready) | Master owner / Michael | Masters | `local-samples/masters/` |

> Before copying files 1, 2, and 5, open them and check that **no customer data is embedded** (for example, sample rows hard-coded in the HTML). Even if they're clean, the `reference/` folder stays git-ignored as a precaution.

### 0.2 Local folder layout (Michael creates this before starting Claude Code)
```
C:\dev\df-sales-workspace\          <- git repo (clone from GitHub, step B2)
├─ DF_Workspace_GitHubPages_Build_Spec.md
├─ reference\                        <- git-ignored
│  ├─ v2-demo\DF_Sales_Workspace_v2.html
│  ├─ v2-project\  (unzipped)
│  ├─ v1-demo\DF_Sales_Workspace_Demo.html
│  ├─ df-html-generator\  (copy of OneDrive Pipeline_APP/DF_HTML)
│  └─ docs\DF_Workspace_v2_Setup_Guide.docx
└─ local-samples\                    <- git-ignored, real data
   ├─ DF12_Complete_AMEA_1123_new.xlsx
   ├─ DF12_Complete_AMER_1123.xlsx
   ├─ DF12_Complete_EUROPE_1123.xlsx
   ├─ DF12_Loins_1126.xlsx
   ├─ 2027_BG_For_DF_HTML.xlsx
   └─ masters\
```
Use a local folder **outside** OneDrive (for example `C:\dev`), so `node_modules` and the real data aren't synced around.

### 0.3 How the pieces relate
```
2027_BG_For_DF_HTML.xlsx --(DF_HTML generator)--> DF12_*.xlsx (4 regional files)
        --(admin uploads in the new Workspace)--> SharePoint lists --> Sales edit + live dashboard
        --(admin exports)--> edited DF12 files + Power BI table + change log
```
The new app **does not replace** the DF_HTML generator in phase 1. It takes the generator's output files as input. Replacing the generator, by uploading `2027_BG_For_DF_HTML.xlsx` directly, is a possible **phase 2**. Claude Code should read the generator code so the parser stays compatible with it, but must **not** change the generator.

### 0.4 What Claude Code must read first (in this order)
2. `reference/v2-source/README.md`, then `reference/v2-source/js/{units,rules,parser,oil,masters,store,exporter}.js`, then `providers__sharepoint.js`.
3. `reference/v2-demo/DF_Sales_Workspace_v2.html`: open it in a browser for the UI and behaviour.
4. `reference/docs/DF_Workspace_v2_Setup_Guide.docx` §6 for the list columns.
5. `reference/df-html-generator/` to understand how the DF12 files are produced.

---

## PART A: Who does what

| Step | Michael / IT (Claude Code **cannot** do these) | Claude Code |
|---|---|---|
| Approvals | Get Group Digital / IT approval to host on GitHub Pages | – |
| GitHub | Create the repo under a **company GitHub organization** (preferred) or your account, and turn on Pages | Write the code, workflows, `.gitignore`, and secret scanning |
| Entra ID | Register the app, set the redirect URIs, grant admin consent | Write the MSAL code that uses the IDs you give it |
| SharePoint | Create the site, grant permissions, run the list-creation script | Write the list-creation script, the schema, and the Graph provider |
| Users & masters | Fill in `DF_Users`, the oil map, and the material master | Write the import and validation |
| Testing | Sign in with real accounts and run the pilot | Unit tests, mocked Graph tests, and browser tests |

Everything in **PART B** is manual for Michael or IT. **PART C onward** is for Claude Code.

---

## PART B: Manual setup checklist (Michael / IT)

Do these in order. Record each value in a private note, **never in the repo**, except the values marked *public-safe*.

### B1. Approval (before any work)
- [ ] Send Group Digital a request covering: hosting on GitHub Pages (a public static site with no data), Entra sign-in, SharePoint as the data store, and the data classification of the forecast data.
- [ ] Ask whether Thai Union has a **GitHub Enterprise Cloud** organization. If it does, publish the site **privately**, so only people with repository read access can open it. If not, the site is public (which is acceptable, because it has no data) but needs explicit approval.
- [ ] Ask whether they'll grant **`Sites.Selected`** (preferred: access to one site only) or require `Sites.ReadWrite.All`.

### B2. GitHub
- [ ] Create the repo `df-sales-workspace` (private repo if the plan allows).
- [ ] Settings → **Branches**: protect `main` (require a pull request and passing checks; no force-push).
- [ ] Settings → **Code security**: turn on **Secret scanning**, **Push protection**, and **Dependabot alerts**.
- [ ] Settings → **Pages**: Source = **GitHub Actions**. Set visibility to **Private** if Enterprise Cloud is available.
- [ ] Note the site URL, for example `https://<org>.github.io/df-sales-workspace/` *(public-safe)*.
- [ ] Give Claude Code repository access only, with no org admin rights.

### B3. SharePoint site
- [ ] Create a **private** SharePoint site, "DF Workspace". Owners: Michael plus one backup.
- [ ] Permissions:
  - Admins: **Edit** on all lists.
  - Sales: **Edit** on `DF_Rows`; **Contribute** (add only, no deleting) on `DF_ChangeLog` and `DF_PicOverrides`; **Read** on `DF_Materials`, `DF_Users`, and `DF_Settings`.
  - Viewers: **Read** only.
  - Use **Entra security groups** (`DF-Admins`, `DF-Sales`, `DF-Viewers`) rather than adding individual people.
- [ ] Turn off "Members can share" on the site so data can't be re-shared.
- [ ] Run the list-creation script that Claude Code writes (`scripts/create-lists.ps1`, PnP.PowerShell). It needs a site owner to run it. Then check the indexes it created.
- [ ] Turn on versioning on every list.
- [ ] Note the site URL, for example `https://thaiunion.sharepoint.com/sites/DFWorkspace` *(public-safe)*.

### B4. Entra ID app registration (IT / Entra admin)
- [ ] App registrations → New → Name `DF Sales Workspace` → **Single tenant** (Thai Union only).
- [ ] Platform: **Single-page application (SPA)**. Do **not** use the "Web" platform, and do **not** create a client secret.
- [ ] Redirect URIs:
  - `https://<org>.github.io/df-sales-workspace/` (production)
  - `http://localhost:5173/` (local development only; remove it after go-live if IT prefers)
- [ ] Turn **off** implicit grant (both the access token and ID token options). MSAL uses auth code + PKCE.
- [ ] API permissions (delegated): `User.Read`, plus **`Sites.Selected`** (preferred) or `Sites.ReadWrite.All` → **Grant admin consent**.
- [ ] If using `Sites.Selected`, an admin must grant the app **write** access to the DF Workspace site. Microsoft's docs cover the Graph call (`POST /sites/{site-id}/permissions`). Delegated `Sites.Selected` still requires the **user** to have SharePoint permission as well.
- [ ] Enterprise applications → the app → Properties → **Assignment required = Yes**. Assign the `DF-Admins`, `DF-Sales`, and `DF-Viewers` groups, so only these people can sign in at all.
- [ ] Optional: apply the company Conditional Access policy (MFA, compliant devices).
- [ ] Record the **Client ID** and **Tenant ID**. Both are *public-safe*: they identify the app but grant nothing.

### B5. Data and users
- [ ] Fill in `DF_Users`: email, PIC name exactly as in the DF files, and role.
- [ ] Import the official oil-code map and the material master.
- [ ] Keep the DF sample workbooks **only on your PC / OneDrive**. Never put them in the repo.

### B6. Business decisions to confirm (with your manager)
1. Can Sales edit Pipeline rows, or only Forecast?
2. Lock the current month, or the current month + 1?
3. Is 2026 data needed?
4. Do PIC changes always need admin approval?
5. Who else is an admin?
6. How many rounds stay live before archiving?

### B7. Go-live
- [ ] Pilot with 2–3 Sales PICs for one round.
- [ ] Try the URL with a non-assigned account: sign-in must be refused.
- [ ] Remove the `localhost` redirect URI if IT requires it.

---

## PART C: Security requirements (Claude Code: MUST follow)

### C1. Never in the repository
- No DF workbooks, no exports, and no CSV/JSON containing customer, material, or quantity data. That includes test fixtures: tests that need real files read them from a **git-ignored** `local-samples/` folder and are skipped when it's missing. Synthetic fixtures (made-up customers like `CUST-A`) are allowed.
- No client secrets, passwords, tokens, cookies, or `.env` files with credentials. The app needs **none**.
- No real user emails or names in code or tests.
- Starting `.gitignore`: `reference/`, `local-samples/`, `*.xlsx`, `*.xls`, `*.csv`, `exports/`, `.env*`, `node_modules/`, `dist/`, `*.log`.
- Add **gitleaks** as a pre-commit hook and as a CI step. Add a CI check that **fails if any `.xlsx`/`.csv` file is tracked**.

### C2. Configuration
- `public/config.json` holds only public-safe values: `tenantId`, `clientId`, `siteUrl`, `redirectUri`, and the list names. Document that these values are not secrets.

### C3. Authentication
- Use `@azure/msal-browser` (bundled from npm, not a CDN) with **auth code + PKCE** (the default) and `authority = https://login.microsoftonline.com/<tenantId>`.
- Token cache: `sessionStorage` (cleared when the tab closes). Never write tokens to `localStorage` or to logs.
- Request the minimum scopes: `User.Read` and `Sites.Selected` (or the scope IT approves), set in config.
- Use a sign-in **redirect** flow and handle `handleRedirectPromise()` on load.
- Add a sign-out button: `logoutRedirect`, then clear the in-memory state and IndexedDB.
- On first load, call `/me`, then look the user up in `DF_Users`. If they aren't there, show an "Access not set up — contact admin" screen. If Graph returns 403, show "No access to DF data."

### C4. Browser hardening
- Add a strict CSP `<meta http-equiv="Content-Security-Policy">`:
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https://login.microsoftonline.com https://graph.microsoft.com; frame-src https://login.microsoftonline.com; img-src 'self' data: blob:; object-src 'none'; base-uri 'self'; form-action 'self'`
- No inline scripts, no `eval`, and no `innerHTML` with data values. Render through the framework or `textContent`. Cell values from Excel or SharePoint are **untrusted**.
- Formula-injection guard on export: prefix any text cell starting with `= + - @` or a tab/CR with `'`.
- Add `<meta name="referrer" content="no-referrer">`.
- No analytics, trackers, or third-party fonts.

### C5. Data in the browser
- Keep data in memory. The offline draft (unsaved edits) can go in IndexedDB **per user** (keyed by the user's object ID) and is cleared on sign-out. Show a "Clear local data" button.
- Exports are created client-side and downloaded. Nothing is uploaded anywhere except SharePoint.

### C6. Authorisation, and its limit
- The app enforces the roles (admin/sales/viewer), own-row editing, and locked months. **Also** write a "Known limitation" section in the README: a user with Edit rights on `DF_Rows` could change rows directly in SharePoint. The change log and SharePoint versioning make such changes traceable. If strict row-level security is required later, move to Dataverse or a Power Automate approval path.
- Validate on every write: the `RowKey` exists, the month is unlocked, the value is numeric and within range (|tons| < 100,000), and the role allows the action.

### C7. Supply chain
- Pin dependency versions with `package-lock.json`, and run `npm audit --audit-level=high` in CI.
- Keep dependencies minimal: MSAL, SheetJS (**install from the official SheetJS CDN tarball as an npm dependency**; it's still bundled into the site), a grid library, a chart library, and the framework.
- Add Dependabot for npm and GitHub Actions. Pin Actions to commit SHAs.

---

## PART D: Functional requirements (port from v2; behaviour must match)

Port `reference/v2-source/js/{units,rules,parser,oil,masters,store,exporter}.js`. **Don't simplify the rules.** Report any conflict with this spec instead of guessing.

1. **Upload (admin):** parse the 4 regional workbooks in the browser. Carton-native (AMEA/AMER) versus tons-native (Europe/Loins). Typed-ton override: a numeric tons cell with no formula in a carton-native file is kept. Broken formulas (`#REF!` or cached zero) are recalculated from cartons × NW × pack and listed as warnings. Keep the source values so unedited months export unchanged. Show a preview, then **Publish round**.
2. **UOM:** store in tons. `Tons = Cartons×NW×Pack/1e6`, `Cans = Cartons×Pack`, `Tons = Cans×NW/1e6`. Editing any unit updates the others immediately. Rows without NW/pack are tons-only, with a tooltip. Cartons are integers in the export.
3. **Grid:** virtualised (2,500+ rows). Month columns. Lock months by **Bangkok time (UTC+7)**. Filters: region, year, zone, BU, customer, ship-to, PIC, species, packaging/can size, style, oil, factory, priority, mine, changed, flagged. Undo. Paste from Excel with a preview. Negative quantities are allowed but flagged.
4. **PIC change:** a request is approved by the admin, with an optional "remember for this customer" rule that's applied to future uploads.
5. **Add row:** a known code auto-fills from the master. An unknown or blank code gets the user's manual details (or a temp code `NEW-0001`…). The row is **Unverified** and **pending approval**. The admin maps it to a real code, which updates all rows and the master. Admin-added SO/Pipeline rows are flagged "verify in SAP".
6. **Duplicate key:** Region + Year + Customer + ShipTo + Factory + Material + Priority.
7. **Dashboard (same screen, live):** KPIs (tons/cartons/cans, rows, changed, pending, unverified). Charts by month, species, packaging/can size, **oil type**, style, PIC, zone, top customers, and BU, each with a unit toggle. Shares the grid filters. Oil classification order: file → code map → description → N/A.
8. **Review queues (admin):** PIC requests, added rows, unverified codes, conflicts.
9. **Data health:** broken formulas, negatives, missing NW/pack, oil N/A, unverified codes, duplicates.
10. **Change log:** who, when (Bangkok time), row, field, old, new, unit, reason → `DF_ChangeLog`.
11. **Exports:** edited DF workbooks in the original layout, the Power BI long table, the change log, and the masters.
12. **Concurrency:** send `If-Match` with the eTag on every update. On 412, show a conflict dialog (Theirs / Mine / per-month). **Never silently drop the user's edit** (this fixes a v2 weakness). Poll every 30–60 s for `Modified > lastSync` within the current `RoundKey`s.

### SharePoint lists (`scripts/create-lists.ps1` must create these exactly)
Use `reference/v2-source/js/providers__sharepoint.js` and the v2 Setup Guide §6 as the column source of truth.

| List | Purpose | Indexed columns |
|---|---|---|
| `DF_Rows` | One item per row per round; months as `MonthTonsJson`, source as `SourceJson` | `RoundKey`, `RowKey`, `SalesPIC` |
| `DF_ChangeLog` | Audit | `RoundKey`, `At` |
| `DF_Materials` | Master | `Code` |
| `DF_PicOverrides` | Rules and requests | `Customer`, `Status` |
| `DF_Users` | Email → PIC → role | `Email` |
| `DF_Settings` | `CurrentRound`, `CurrentKeys`, `LockedMonths`, `NextTempCode` | `Key` |

- 5,000-item threshold: **always** filter `DF_Rows` by the indexed `RoundKey` (e.g. `DF12|AMEA|2027`) with `Prefer: HonorNonIndexedQueriesWarningMayFailRandomly` **not** set. Page with `$top=500` and `@odata.nextLink`.
- Writes: use Graph `$batch` in groups of 20. Handle 429/503 with `Retry-After` and exponential backoff. Publishing about 7,500 rows needs a progress bar and must be resumable after an interruption.

---

## PART E: Tech stack & repo layout
- Vite + TypeScript + React (or vanilla TS if simpler, matching v2), Vitest, Playwright.
- `@azure/msal-browser`, SheetJS, a virtual grid (TanStack), charts (ECharts or Recharts). Everything is bundled, with no CDNs at runtime.
- Vite `base: '/df-sales-workspace/'` for Pages.

```
/src  (auth/, data/providers/{graph,local,mock}.ts, logic/, ui/)
/public/config.json      (public-safe IDs only)
/scripts/create-lists.ps1
/tests/{unit,graph-mock,e2e}
/local-samples/          (git-ignored)
/.github/workflows/{ci.yml,deploy.yml}
/.github/dependabot.yml
SECURITY.md  README.md  .gitignore  .gitleaks.toml
```

- `ci.yml` (on PR): lint, type-check, unit tests, mocked Graph tests, `npm audit`, gitleaks, the "no data files tracked" check, and the build.
- `deploy.yml` (on push to `main`): build → `actions/upload-pages-artifact` → `actions/deploy-pages`. Permissions: `pages: write`, `id-token: write`, `contents: read` only.

---

## PART F: Acceptance tests

**Logic** (needs `local-samples/`, skipped in CI):

| Check | Expected |
|---|---|
| 2027 tons for AMEA, AMER, Europe, Loins, and AMER cartons | Match `local-samples/expected-totals.json` (kept out of the repo: real figures) |
| AMER 2027 | 8 `#REF!` warnings |
| Negative-quantity rows | 129 |
| Export with no edits | Cell-for-cell equal to the source |

**Always run in CI** (synthetic data): unit round-trips (cans ↔ cartons ↔ tons), tons-only rows, the duplicate key including factory, temp-code sequence and remap, locked months by Bangkok time, Sales blocked on others' rows, the CSV/Excel formula-injection guard, and the 412 conflict that keeps the user's value.

**Security checks:**
- The built `dist/` contains no `.xlsx`/`.csv` and no strings matching secret patterns (gitleaks over `dist/`).
- The CSP meta tag is present, there are no inline scripts in `dist/index.html`, and there's no `eval` in the bundle.
- Tokens are never present in `localStorage` (Playwright check with a mocked MSAL).

**Manual (Michael):** an assigned user can sign in and edit; an unassigned account is refused; a Sales user can't edit another PIC's row; a viewer can't save; two users editing the same cell get the conflict dialog.

---

## PART G: Phases (stop after each one and report)

| # | Claude Code does | Michael does before or after |
|---|---|---|
| 0 | – | Set up the folders and files per PART 0 |
| 1 | Repo scaffold, `.gitignore`, gitleaks, CI, `SECURITY.md` | B2 done |
| 2 | Port the logic to TypeScript plus tests (PART F logic) | Put the samples in `local-samples/` |
| 3 | UI on the local/mock provider: dashboard, grid, requests, review, health, log, exports | Review the demo; answer B6 |
| 4 | MSAL auth plus the Graph provider, tested against the mock; `create-lists.ps1` | B3 + B4 done; run the script |
| 5 | Wire up the real config; local test with `localhost` redirect | Sign in and test with your account |
| 6 | Conflict handling, retry/backoff, resumable publish, performance | Two-user test |
| 7 | `deploy.yml`, then deploy to Pages | Pilot (B7) |

---

## PART H: First prompt to give Claude Code
> Read `DF_Workspace_GitHubPages_Build_Spec.md` fully, especially PART C (security). Follow PART 0: confirm that every file in 0.1 is in place (list any missing ones; stop only if `reference/v2-demo/DF_Sales_Workspace_v2.html` or `reference/v2-source/js/` is missing), confirm that `reference/` and `local-samples/` are git-ignored **before** the first commit, then read the files in the 0.4 order. Do **Phase 1 and Phase 2 only**. Never commit any `.xlsx`, `.csv`, real names, emails, or secrets. Real-file tests must read from `local-samples/` and skip when it's absent. When you're done, report: the files created, test results, any conflicts between the spec and the reference code, and the assumptions you made.
