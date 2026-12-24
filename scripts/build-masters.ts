/**
 * Generates local-samples/masters/DF_Masters.xlsx from the raw reference files.
 * Run with: npm run build:masters
 * local-samples/ is git-ignored; this is a local admin step, not something CI runs.
 */
import fs, { existsSync } from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { buildMasters, writeMastersWorkbook } from '../src/logic/buildMasters';

XLSX.set_fs(fs);

const root = path.resolve(import.meta.dirname, '..');
const samples = path.join(root, 'local-samples');

const files = {
  customerMaterialMaster: path.join(samples, 'Customer_Material_Master.xlsx'),
  picForHtml: path.join(samples, 'PIC_For_HTML.xlsx'),
  materialCodeStructure: path.join(samples, 'masters', 'Material_Code_Structure.xlsx'),
};

for (const [name, p] of Object.entries(files)) {
  if (!existsSync(p)) {
    console.error(`Missing ${name}: ${p}`);
    process.exit(1);
  }
}

const result = buildMasters({
  customerMaterialMaster: XLSX.readFile(files.customerMaterialMaster),
  picForHtml: XLSX.readFile(files.picForHtml),
  materialCodeStructure: XLSX.readFile(files.materialCodeStructure),
});

const outPath = path.join(samples, 'masters', 'DF_Masters.xlsx');
XLSX.writeFile(writeMastersWorkbook(result), outPath);

console.log(`Wrote ${outPath}`);
console.log(`Materials: ${result.stats.totalMaterials} (oil resolved: ${result.stats.oilResolved}, oil N/A: ${result.stats.oilNA})`);
console.log(`PIC assignment rules: ${result.picAssignments.length}, PICs: ${result.pics.length}`);
