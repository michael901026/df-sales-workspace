/**
 * The SheetJS standalone build (installed from the official CDN tarball, not the
 * vulnerable npm registry package — see SECURITY.md / spec PART C7) doesn't
 * auto-detect Node's `fs` the way the npm package did, so XLSX.readFile needs it
 * wired up explicitly. Browser code never calls readFile, so this only matters here.
 */
import fs from 'node:fs';
import * as XLSX from 'xlsx';

XLSX.set_fs(fs);
