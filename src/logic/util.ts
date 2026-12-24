/**
 * Small, dependency-free helpers shared by the logic modules.
 * Ported from reference/v2-source/js/util.js. DOM-only helpers ($, $$, html,
 * esc, download) are deferred to src/ui in a later phase.
 */
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function num(v: unknown): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const n = Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : null;
}

export function text(v: unknown): string {
  return v == null ? '' : String(v).trim();
}

export function fmt(v: number | null | undefined, dp = 0): string {
  if (v == null || !Number.isFinite(v)) return '';
  return v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

export function compact(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e4) return (v / 1e3).toFixed(1) + 'K';
  return fmt(v, a < 100 ? 1 : 0);
}

export function uid(prefix = ''): string {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function sum(arr: Array<number | null | undefined>): number {
  return arr.reduce<number>((a, b) => a + (b || 0), 0);
}

export function clone<T>(o: T): T {
  return typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o));
}

export function uniqSorted(arr: Array<string | null | undefined>): string[] {
  return Array.from(new Set(arr.filter((x): x is string => x != null && x !== ''))).sort((a, b) =>
    String(a).localeCompare(String(b))
  );
}

export function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

export function createEmitter<TPayload = unknown>() {
  const map = new Map<string, Set<(payload: TPayload) => void>>();
  return {
    on(evt: string, fn: (payload: TPayload) => void) {
      if (!map.has(evt)) map.set(evt, new Set());
      map.get(evt)!.add(fn);
      return () => map.get(evt)!.delete(fn);
    },
    emit(evt: string, payload: TPayload) {
      (map.get(evt) || []).forEach((fn) => {
        try {
          fn(payload);
        } catch (e) {
          console.error('[DFW] listener error', evt, e);
        }
      });
    },
  };
}
