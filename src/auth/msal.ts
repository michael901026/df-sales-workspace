/**
 * Sign-in with Entra ID (MSAL, auth code + PKCE). Tokens are cached in
 * sessionStorage only (cleared when the tab closes), per CLAUDE.md's safety
 * rules. No client secret is used or needed — this is a public SPA client.
 */
import { PublicClientApplication, InteractionRequiredAuthError, type AccountInfo } from '@azure/msal-browser';
import { config } from '../logic/config';

let msal: PublicClientApplication | null = null;

function redirectUri(): string {
  // config.json names the live site. When running somewhere else (localhost), come back here instead.
  const configured = config.sharepoint.redirectUri;
  if (configured && new URL(configured).origin === window.location.origin) return configured;
  return window.location.origin + import.meta.env.BASE_URL;
}

async function getMsal(): Promise<PublicClientApplication> {
  if (msal) return msal;
  msal = new PublicClientApplication({
    auth: {
      clientId: config.sharepoint.clientId,
      authority: `https://login.microsoftonline.com/${config.sharepoint.tenantId}`,
      redirectUri: redirectUri(),
    },
    cache: {
      cacheLocation: 'sessionStorage',
    },
  });
  await msal.initialize();
  return msal;
}

/** Call once on app start. Completes a redirect sign-in if one is in progress. */
export async function handleRedirect(): Promise<AccountInfo | null> {
  const app = await getMsal();
  const result = await app.handleRedirectPromise();
  if (result?.account) {
    app.setActiveAccount(result.account);
    return result.account;
  }
  const accounts = app.getAllAccounts();
  if (accounts.length) {
    app.setActiveAccount(accounts[0]);
    return accounts[0];
  }
  return null;
}

export async function signIn(): Promise<void> {
  const app = await getMsal();
  await app.loginRedirect({ scopes: config.sharepoint.scopes });
}

export async function signOut(): Promise<void> {
  const app = await getMsal();
  const account = app.getActiveAccount() ?? undefined;
  await app.logoutRedirect({ account });
}

export function getActiveAccount(): AccountInfo | null {
  return msal?.getActiveAccount() ?? null;
}

/** Acquire a Graph access token, falling back to an interactive redirect if silent acquisition fails. */
export async function getToken(scopes: string[] = config.sharepoint.scopes): Promise<string> {
  const app = await getMsal();
  const account = app.getActiveAccount();
  if (!account) throw new Error('Not signed in.');
  try {
    const result = await app.acquireTokenSilent({ scopes, account });
    return result.accessToken;
  } catch (e) {
    if (e instanceof InteractionRequiredAuthError) {
      await app.acquireTokenRedirect({ scopes, account });
      // acquireTokenRedirect navigates away; nothing more runs after this.
      return '';
    }
    throw e;
  }
}
