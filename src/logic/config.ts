/**
 * Runtime configuration. Ported from reference/v2-source/js/config.js.
 * Everything environment-specific lives here so the rest of the code never
 * changes between the local demo and the hosted SharePoint version.
 */
export const config = {
  appName: 'DF Sales Workspace',
  version: '2.0.0',

  rules: {
    editablePriorities: ['4-Customer Forecast', '5-Forecast'],
    salesCanAddPriorities: ['4-Customer Forecast', '5-Forecast'],
    adminCanAddPriorities: ['1-SO', '2-Pipeline', '4-Customer Forecast', '5-Forecast'],
    verifyAgainstSapPriorities: ['1-SO', '2-Pipeline'],
    lastRoundLabel: 'Last Round',
    requireApproval: true,
    salesEditOwnRowsOnly: true,
    /** Months up to and including this month are locked. null = use today's date. Format 'YYYY-MM'. */
    lockThrough: null as string | null,
    tempCodePrefix: 'NEW-',
    standardCodeLength: 18,
  },

  priorities: [
    { key: '1-SO', color: '#1f4e9c' },
    { key: '2-Pipeline', color: '#3d8bd9' },
    { key: '4-Customer Forecast', color: '#f0a43a' },
    { key: '5-Forecast', color: '#e8743b' },
  ],

  sharepoint: {
    tenantId: '<TENANT_ID>',
    clientId: '<APP_CLIENT_ID>',
    siteHost: 'thaiunion.sharepoint.com',
    sitePath: '/sites/<DF-Workspace-Site>',
    redirectUri: '',
    scopes: ['Sites.ReadWrite.All', 'User.Read'],
    lists: {
      rows: 'DF_Rows',
      changeLog: 'DF_ChangeLog',
      materials: 'DF_Materials',
      picOverrides: 'DF_PicOverrides',
      users: 'DF_Users',
      settings: 'DF_Settings',
    },
    pollSeconds: 60,
    batchSize: 20,
  },
};

/**
 * public/config.json carries the per-deployment, non-secret SharePoint settings
 * (Tenant ID, Client ID, site URL, redirect URI). It's fetched at runtime, not
 * baked into the build, so Michael can fill it in after deploying without a
 * rebuild. Falls back to the placeholders above (local demo mode) if missing.
 */
export async function loadRuntimeConfig(): Promise<void> {
  try {
    const base = import.meta.env.BASE_URL || '/';
    const res = await fetch(`${base}config.json`.replace(/\/{2,}/g, '/'), { cache: 'no-store' });
    if (!res.ok) return;
    const json = await res.json();
    if (json.tenantId) config.sharepoint.tenantId = json.tenantId;
    if (json.clientId) config.sharepoint.clientId = json.clientId;
    if (json.siteUrl) {
      try {
        const u = new URL(json.siteUrl);
        config.sharepoint.siteHost = u.host;
        config.sharepoint.sitePath = u.pathname;
      } catch {
        /* leave defaults if siteUrl is malformed */
      }
    }
    if (json.redirectUri) config.sharepoint.redirectUri = json.redirectUri;
    if (json.lists) Object.assign(config.sharepoint.lists, json.lists);
  } catch (e) {
    console.error('[DFW] could not load config.json, staying in local demo mode', e);
  }
}

/** True once config.json has replaced the placeholder Tenant ID / Client ID. */
function isPlaceholder(v: string): boolean {
  return !v || /^</.test(v) || /^REPLACE_/.test(v);
}
export function hasSharePointConfig(): boolean {
  return !isPlaceholder(config.sharepoint.tenantId) && !isPlaceholder(config.sharepoint.clientId);
}
