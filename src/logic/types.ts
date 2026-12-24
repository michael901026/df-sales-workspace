export type Uom = 'tons' | 'cartons' | 'cans';
export type OilSource = 'file' | 'official map' | 'code map' | 'description' | 'manual' | 'n/a' | 'none' | '';
export type MasterStatus = 'verified' | 'unverified' | 'temp';
export type RowStatus = 'active' | 'pending' | 'rejected';
export type RowOrigin = 'file' | 'added';
export type Role = 'admin' | 'sales' | 'viewer';

export interface PendingPic {
  to: string;
  by: string;
  at: string;
  reason: string;
  remember: boolean;
}

export interface Row {
  id: string;
  round: string;
  region: string;
  year: number;
  sheet: string;
  srcRow: number | null;
  nativeUom: Uom;

  pic: string;
  priority: string;
  zone: string;
  dest: string;
  factory: string;
  custCode: string;
  buyer: string;
  shipToCode: string;
  shipTo: string;

  material: string;
  desc: string;
  nw: number | null;
  pack: number | null;
  bu: string;
  species: string;
  style: string;
  pkg: string;

  oilDigit: string;
  oilType: string;
  oilSource: OilSource;
  yieldLoin?: number | null;
  fishLoin?: string;

  origin: RowOrigin;
  status: RowStatus;
  masterStatus: MasterStatus;
  pendingPic: PendingPic | null;
  verifySap: boolean;

  qty: number[];
  base: number[] | null;
  baseNative: (number | null)[] | null;

  createdBy?: string;
  createdAt?: string;
  note?: string;
}

export interface Dataset {
  region: string;
  round: string;
  year: number;
  sheetName: string;
  nativeUom: Uom;
  fileName: string;
  rows: Row[];
}

export interface ParseResult {
  datasets: Dataset[];
  warnings: string[];
}

export interface User {
  name: string;
  role: Role;
}

export interface Customer {
  custCode: string;
  buyer: string;
  zone: string;
  dest: string;
  factory: string;
  region: string;
  shipTos: Map<string, string>;
  pics: Map<string, number>;
  defaultPic: string;
}

export interface Material {
  code: string;
  desc: string;
  nw: number | null;
  pack: number | null;
  bu: string;
  species: string;
  style: string;
  pkg: string;
  oilType: string;
  oilDigit: string;
  masterStatus: MasterStatus;
  source: string;
}

export interface MasterAdds {
  materials: Material[];
  picOverrides: Record<string, string>;
  pics: string[];
}

export interface Masters {
  materials: Map<string, Material>;
  customers: Map<string, Customer>;
  pics: string[];
  options: Record<string, string[]>;
}

export interface LogEntry {
  id: string;
  at: string;
  by: string;
  rowId: string;
  type: string;
  field: string;
  before: unknown;
  after: unknown;
  note?: string;
  uom?: string;
}
