/** Local-demo persistence: save/restore the workspace to this browser's localStorage. */
import { store } from './store';

const KEY = 'dfw.local.v2';

export function loadLocal(): boolean {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return false;
    return store.hydrate(JSON.parse(raw));
  } catch (e) {
    console.error('[DFW] could not restore local workspace', e);
    return false;
  }
}

export function clearLocal() {
  localStorage.removeItem(KEY);
}

let timer: ReturnType<typeof setTimeout> | null = null;
export type SyncState = 'ok' | 'saving' | 'error';
let onSync: ((state: SyncState, text: string) => void) | null = null;
export function setSyncListener(fn: typeof onSync) {
  onSync = fn;
}

export function scheduleSave() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    if (!store.hasDirty()) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(store.serialize()));
      store.takeDirty();
      const now = new Date();
      onSync?.('ok', `Saved in this browser · ${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
    } catch (e) {
      console.error('[DFW] save failed', e);
      onSync?.('error', 'Not saved — retrying');
      setTimeout(scheduleSave, 5000);
    }
  }, 700);
}
