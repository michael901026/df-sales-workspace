/**
 * Master data derived from the uploaded DF files, plus admin-maintained additions.
 *  - materials: code → attributes (NW, pack, species, packaging, oil …) and masterStatus
 *  - customers: customer code → buyer, zone, destination, factory, ship-tos, default PIC
 *  - pics: list of Sales PIC names
 * Ported from reference/v2-source/js/masters.js.
 */
import { config } from './config';
import { uniqSorted } from './util';
import type { Customer, Masters, MasterAdds, Material, Row } from './types';

const LR = config.rules.lastRoundLabel;

export function pickMaterial(r: Row, source: string): Material {
  return {
    code: r.material,
    desc: r.desc,
    nw: r.nw,
    pack: r.pack,
    bu: r.bu,
    species: r.species,
    style: r.style,
    pkg: r.pkg,
    oilType: r.oilType,
    oilDigit: r.oilDigit,
    masterStatus: r.masterStatus || 'verified',
    source,
  };
}

export function build(rows: Row[], extra: Partial<MasterAdds> = {}): Masters {
  const materials = new Map<string, Material>();
  const customers = new Map<string, Customer>();
  const picCount = new Map<string, number>();

  for (const r of rows) {
    if (r.status === 'rejected') continue;
    if (r.material && !materials.has(r.material) && r.masterStatus === 'verified') {
      materials.set(r.material, pickMaterial(r, 'DF file'));
    }
    if (r.custCode) {
      if (!customers.has(r.custCode)) {
        customers.set(r.custCode, {
          custCode: r.custCode,
          buyer: r.buyer,
          zone: r.zone,
          dest: r.dest,
          factory: r.factory,
          region: r.region,
          shipTos: new Map(),
          pics: new Map(),
          defaultPic: '',
        });
      }
      const c = customers.get(r.custCode)!;
      if (r.shipToCode) c.shipTos.set(r.shipToCode, r.shipTo);
      if (r.pic && r.priority !== LR) c.pics.set(r.pic, (c.pics.get(r.pic) || 0) + 1);
    }
    if (r.pic) picCount.set(r.pic, (picCount.get(r.pic) || 0) + 1);
  }

  // Admin-maintained master rows (approved new items, imported master file) override derived ones
  (extra.materials || []).forEach((m) => materials.set(m.code, { ...materials.get(m.code), ...m }));
  (extra.pics || []).forEach((p) => picCount.set(p, picCount.get(p) || 0));
  customers.forEach((c) => {
    const override = extra.picOverrides && extra.picOverrides[c.custCode];
    c.defaultPic =
      override ||
      [...c.pics.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0])[0] ||
      '';
  });

  const active = rows.filter((r) => r.status !== 'rejected');
  const opt = (k: keyof Row) => uniqSorted(active.map((r) => r[k] as string));

  return {
    materials,
    customers,
    pics: uniqSorted([...picCount.keys()]),
    options: {
      species: opt('species'),
      style: opt('style'),
      pkg: opt('pkg'),
      oilType: opt('oilType').filter((x) => !x.startsWith('N/A')),
      bu: opt('bu'),
      factory: opt('factory'),
      zone: opt('zone'),
      region: opt('region'),
    },
  };
}
