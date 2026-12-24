/**
 * Oil / medium classification.
 * Order of evidence: 1) value in the file  2) official oil-code map (uploaded master)
 * 3) 3-character oil digit learned from rows that have an oil type (chars 6-8 of 18-char codes)
 * 4) keyword in the material description  5) 'N/A'.
 * The source is stored on each row so users can see how confident the label is.
 * Ported from reference/v2-source/js/oil.js.
 */
import { config } from './config';
import type { Row } from './types';

const KEYWORDS: Array<[RegExp, string]> = [
  [/SOYBEAN|SOYA/i, 'Soybean Oil'],
  [/SUNFLOWER/i, 'Sunflower Oil'],
  [/OLIVE/i, 'Olive Oil'],
  [/SPRING\s*WATER/i, 'Spring Water'],
  [/BRINE/i, 'Brine'],
  [/MAYO/i, 'Mayonnaise'],
  [/SAUCE/i, 'Sauce'],
  [/CURRY/i, 'Curry'],
  [/\bIN\s+WATER\b/i, 'Water'],
];

export function digitOf(row: Pick<Row, 'material'>): string {
  return row.material && row.material.length === config.rules.standardCodeLength
    ? row.material.slice(5, 8).toUpperCase()
    : '';
}

/**
 * Business group from the material code's 2nd character (Code2 of the official
 * structure: A/B/C/D/K/L). The official oil digit (Code6-8) is only unique WITHIN
 * a group — e.g. digit "9AA" means "Vegetables" in the AB group's official table
 * but "Salad Cream Cheese" in CD (275 such collisions found in the real master
 * data). The v2 prototype's officialMap was a single flat digit→type Map, which
 * would silently mis-classify whichever group it wasn't built from; this keys the
 * official map by group so each group's digits stay disambiguated.
 */
export function groupOf(material: string): 'AB' | 'CD' | 'KL' | '' {
  const c2 = (material || '').charAt(1).toUpperCase();
  if (c2 === 'A' || c2 === 'B') return 'AB';
  if (c2 === 'C' || c2 === 'D') return 'CD';
  if (c2 === 'K' || c2 === 'L') return 'KL';
  return '';
}

function officialKey(row: Pick<Row, 'material'>, digit: string): string {
  const g = groupOf(row.material);
  return g ? `${g}:${digit}` : digit;
}

function isLoins(row: Pick<Row, 'region' | 'bu'>): boolean {
  return row.region === 'LOINS' || (row.bu || '').startsWith('LOINS');
}

/** Learn digit → oil type (majority vote) from rows that carry an oil type. */
export function learn(rows: Row[]): Map<string, string> {
  const votes = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (isLoins(r) || r.oilSource !== 'file' || !r.oilType) continue;
    const d = digitOf(r);
    if (!d) continue;
    if (!votes.has(d)) votes.set(d, new Map());
    const v = votes.get(d)!;
    v.set(r.oilType, (v.get(r.oilType) || 0) + 1);
  }
  const map = new Map<string, string>();
  votes.forEach((v, d) => {
    map.set(d, [...v.entries()].sort((a, b) => b[1] - a[1])[0][0]);
  });
  return map;
}

/** Fill oilType/oilSource for every row. officialMap (Map digit→type) wins over learned codes. */
export function classify(rows: Row[], officialMap: Map<string, string> | null | undefined): Map<string, string> {
  const learned = learn(rows);
  for (const r of rows) {
    if (isLoins(r)) {
      r.oilType = 'N/A (Loins)';
      r.oilSource = 'n/a';
      continue;
    }
    const d = digitOf(r);
    if (!r.oilDigit && d) r.oilDigit = d;
    if (r.oilSource === 'file' || r.oilSource === 'manual') continue;
    const ok = d && officialMap ? officialKey(r, d) : '';
    if (ok && officialMap!.has(ok)) {
      r.oilType = officialMap!.get(ok)!;
      r.oilSource = 'official map';
      continue;
    }
    if (d && learned.has(d)) {
      r.oilType = learned.get(d)!;
      r.oilSource = 'code map';
      continue;
    }
    const kw = KEYWORDS.find(([re]) => re.test(r.desc || ''));
    if (kw) {
      r.oilType = kw[1];
      r.oilSource = 'description';
      continue;
    }
    r.oilType = 'N/A';
    r.oilSource = 'none';
  }
  return learned;
}

/** Best guess for a single new material (used by the Add-row form). */
export function suggest(
  code: string,
  desc: string,
  officialMap: Map<string, string> | null | undefined,
  learned: Map<string, string> | null | undefined
): { type: string; source: string; digit: string } {
  const d = code && code.length === config.rules.standardCodeLength ? code.slice(5, 8).toUpperCase() : '';
  const ok = d && officialMap ? officialKey({ material: code }, d) : '';
  if (ok && officialMap!.has(ok)) return { type: officialMap!.get(ok)!, source: 'official map', digit: d };
  if (d && learned && learned.has(d)) return { type: learned.get(d)!, source: 'code map', digit: d };
  const kw = KEYWORDS.find(([re]) => re.test(desc || ''));
  return kw ? { type: kw[1], source: 'description', digit: d } : { type: '', source: '', digit: d };
}
