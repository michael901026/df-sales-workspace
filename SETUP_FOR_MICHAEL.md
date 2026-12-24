# Setup for Michael / IT

Everything here is something Claude Code cannot do. Steps are grouped by who does
them and roughly in the order you'll need them.

## 1. Approval (before go-live)
- [ ] Get Group Digital / IT approval to host on GitHub Pages: a public static site,
      no data, Entra sign-in, SharePoint as the data store.
- [ ] Confirm the data classification of the DF forecast data with your data
      governance contact, per Thai Union's Data Classification Policy, before any
      real round is uploaded through the live app.

## 2. GitHub (done so far / still to do)
- [x] Repo created: https://github.com/michael901026/df-sales-workspace (public,
      under your personal account — see note below on Pages visibility).
- [ ] Settings → **Pages**: set Source = **GitHub Actions** (the `deploy.yml`
      workflow is already in the repo; it just needs Pages turned on once).
- [ ] Settings → **Branches**: add a protection rule on `main` (require a pull
      request, require the CI check to pass, no force-push).
- [ ] Settings → **Code security**: turn on Secret scanning, Push protection, and
      Dependabot alerts (Dependabot config is already in the repo).
- [ ] Note the published site URL once Pages is on — it will be
      `https://michael901026.github.io/df-sales-workspace/`.
- [ ] **Note:** on a free personal GitHub account, Pages built from a private repo
      is still publicly reachable by URL (restricting Pages to collaborators only
      needs GitHub Pro/Team/Enterprise). The spec treats this as acceptable since
      the site itself holds no data or secrets — flag to IT if that's not acceptable
      for your situation.

## 3. Entra ID app registration (your IT / Entra admin)
- [ ] App registrations → New → name `DF Sales Workspace` → **Single tenant**.
- [ ] Platform: **Single-page application (SPA)**. Do not use "Web", and do not
      create a client secret.
- [ ] Redirect URIs: the Pages URL above (production), plus `http://localhost:5173/`
      for local dev (remove after go-live if IT prefers).
- [ ] Turn **off** implicit grant (both access token and ID token).
- [ ] API permissions (delegated): `User.Read` + `Sites.Selected` (preferred) or
      `Sites.ReadWrite.All` → grant admin consent.
- [ ] If using `Sites.Selected`, an admin must also grant the app write access to
      the DF Workspace site specifically (`POST /sites/{site-id}/permissions`).
- [ ] Enterprise applications → the app → Properties → **Assignment required = Yes**;
      assign the `DF-Admins`, `DF-Sales`, `DF-Viewers` groups so only these people
      can sign in at all.
- [ ] Give Claude Code the **Tenant ID** and **Client ID** (both public-safe) once
      issued, to fill into `public/config.json`.

## 4. SharePoint site
- [x] Create a private SharePoint site. Done 2026-12-24: https://thaiunion.sharepoint.com/teams/DFWorkspace. Owners: you plus one backup.
- [ ] Create `DF-Admins`, `DF-Sales`, `DF-Viewers` as Entra security groups and use
      them for SharePoint permissions (not individual people):
      - Admins: Edit on all lists.
      - Sales: Edit on `DF_Rows`; Contribute (add-only) on `DF_ChangeLog` and
        `DF_PicOverrides`; Read on `DF_Materials`, `DF_Users`, `DF_Settings`.
      - Viewers: Read only.
- [x] Turn off "Members can share" on the site. Done 2026-12-24.
- [x] Create the 6 lists. Done 2026-12-24 from the signed-in browser and checked (columns,
      indexes, versioning). `scripts/create-lists.ps1` does the same if they ever need
      rebuilding; it needs PowerShell 7 and a Client ID for PnP PowerShell from IT.
- [x] Put the site address and Tenant ID in `public/config.json`. The Client ID is still missing.

## 5. Data and users
- [ ] Fill in the `DF_Users` list: `Title` = work email (lower-case; this is what
      the app matches your sign-in against), `DisplayName`, `PICName` (exactly as
      in the DF files), `Role` = `admin`, `sales`, or `viewer`. Claude Code leaves
      this empty.
- [ ] Fill in `public/config.json` with the Tenant ID, Client ID (from step 3),
      and `siteUrl` (from step 4) — this file is fetched at runtime, so no rebuild
      or redeploy is needed after editing it, just refresh the page.
- [ ] Decide the business questions CLAUDE.md flags: can Sales edit Pipeline or only
      Forecast; lock current month or current + 1; is 2026 data needed; do PIC
      changes always need admin approval; who else is an admin; how many rounds
      stay live before archiving.
- [ ] Keep the real DF12 workbooks and masters only in `local-samples/` on your PC —
      never anywhere in the repo (already git-ignored).

## 6. Go-live
- [ ] Sign in as the admin, use **Admin → Upload** to publish the first round —
      this is the only way rows get into SharePoint. Keep the page open until it says the
      round is published. If it stops, click **Resume upload**; if the page was closed,
      upload the same files again and it carries on where it stopped. Nobody else sees the
      round until every row is in.
- [ ] Pilot with 2–3 Sales PICs for one round. Confirm two people editing at once
      each see the other's changes within about a minute (that's the polling
      interval), and that editing the same cell doesn't silently lose either edit.
- [ ] Try the URL with a non-assigned account — sign-in must be refused.
- [ ] Remove the `localhost` redirect URI once IT confirms it's no longer needed.

## 7. What's not yet proven (Phase 5)
- [ ] The SharePoint connection is tested against a simulated SharePoint, but **not yet
      against the real one**. Once the site exists (step 4), test before the pilot:
      1. Sign in as admin and publish **one small region** (for example Loins).
      2. In SharePoint, open DF_Rows and check the row count matches the app.
      3. Edit a few cells and check they appear in DF_Rows and DF_ChangeLog.
      4. With a second account, change the same month of the same row within a minute.
         The app should show **"Edited by two people"** with Theirs / Mine.
      5. Turn Wi-Fi off, edit a cell, and turn it back on. The edit should save itself.
      Remove the test rows from DF_Rows before publishing the real round.
- [ ] If two people add a brand-new item at the same moment, both can get the same
      temporary code (e.g. `NEW-0001`). Check the customer on each row before mapping it.

---

This file will be kept up to date as each build phase lands; new items may be added
in Phase 6 (deploy) if anything else turns out to need your or IT's hands.
