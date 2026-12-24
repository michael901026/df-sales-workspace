/** DF-file upload: read .xlsx files in the browser, parse them, and show a check-before-loading modal. */
import * as XLSX from 'xlsx';
import { fmt, uniqSorted } from '../logic/util';
import { config } from '../logic/config';
import { parseWorkbook } from '../logic/parser';
import { store } from '../data/store';
import * as V from './viewState';
import { toast } from './common';
import { openModal, closeModal } from './dialogHost';
import type { Dataset } from '../logic/types';

const readFile = (file: File) =>
  new Promise<ArrayBuffer>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result as ArrayBuffer);
    fr.onerror = () => reject(fr.error);
    fr.readAsArrayBuffer(file);
  });

/** Set by App.tsx in SharePoint mode, where loading a round also publishes it for everyone. */
interface Publisher {
  /** Throws if this round can't be published. Runs before the current workspace is replaced. */
  check: (datasets: Dataset[]) => Promise<void>;
  publish: () => void;
}
let publisher: Publisher | null = null;
export function setPublisher(p: Publisher | null) {
  publisher = p;
}

export async function handleFiles(files: File[]) {
  files = files.filter((f) => /\.xls[xm]?$/i.test(f.name));
  if (!files.length) {
    toast('Choose .xlsx files.', 'bad');
    return;
  }
  toast(`Reading ${files.length} file(s)…`);
  const datasets: Dataset[] = [];
  const warnings: string[] = [];
  for (const file of files) {
    try {
      const wb = XLSX.read(await readFile(file), { type: 'array', cellFormula: true });
      const res = parseWorkbook(wb, file.name);
      datasets.push(...res.datasets);
      warnings.push(...res.warnings);
    } catch (e) {
      warnings.push(`${file.name}: could not be read (${(e as Error).message}).`);
    }
  }
  if (!datasets.length) {
    openModal((close) => (
      <div className="overlay" onClick={(e) => e.target === e.currentTarget && close()}>
        <div className="modal narrow" role="dialog" aria-modal="true">
          <header>
            <h2>Nothing to load</h2>
            <button type="button" className="btn ghost" onClick={close}>✕</button>
          </header>
          <div className="body">
            {warnings.map((w, i) => (
              <div className="notice bad" key={i}>{w}</div>
            ))}
          </div>
        </div>
      </div>
    ));
    return;
  }
  const rounds = uniqSorted(datasets.map((d) => d.round));
  const dupKeys = uniqSorted(datasets.map((d) => `${d.region}|${d.year}`).filter((k, _i, a) => a.indexOf(k) !== a.lastIndexOf(k)));
  const LR = config.rules.lastRoundLabel;
  const totalRows = datasets.reduce((a, d) => a + d.rows.length, 0);

  openModal((close) => (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" role="dialog" aria-modal="true">
        <header>
          <h2>Check before loading</h2>
          <button type="button" className="btn ghost" onClick={close}>✕</button>
        </header>
        <div className="body">
          {rounds.length > 1 ? (
            <div className="notice warn">
              ⚠ Files come from different rounds: {rounds.join(', ')}. The first one ({rounds[0]}) is used as the round name.
            </div>
          ) : null}
          {dupKeys.length ? (
            <div className="notice bad">⛔ The same region/year appears twice ({dupKeys.join(', ')}). Remove the duplicate file.</div>
          ) : null}
          {warnings.map((w, i) => (
            <div className="notice warn" key={i}>{w}</div>
          ))}
          <table className="t">
            <thead>
              <tr>
                <th>File</th>
                <th>Sheet</th>
                <th>Region</th>
                <th>Year</th>
                <th>Source unit</th>
                <th className="right">Current rows</th>
                <th className="right">Last Round rows</th>
                <th className="right">Current tons</th>
              </tr>
            </thead>
            <tbody>
              {datasets.map((d, i) => {
                const cur = d.rows.filter((r) => r.priority !== LR);
                const t = cur.reduce((a, r) => a + r.qty.reduce((x, y) => x + y, 0), 0);
                return (
                  <tr key={i}>
                    <td>{d.fileName}</td>
                    <td>{d.sheetName}</td>
                    <td>{d.region}</td>
                    <td>{d.year}</td>
                    <td>{d.nativeUom}</td>
                    <td className="num">{fmt(cur.length)}</td>
                    <td className="num">{fmt(d.rows.length - cur.length)}</td>
                    <td className="num">{fmt(t, 1)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {store.state.rows.length ? (
            <div className="notice warn" style={{ marginTop: 10 }}>{publisher
              ? '⚠ Loading uploads this round to SharePoint and switches every user to it.'
              : '⚠ Loading replaces the current workspace (export first if you need the current edits).'}</div>
          ) : null}
        </div>
        <footer>
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button
            type="button"
            className="btn primary"
            disabled={dupKeys.length > 0}
            onClick={async () => {
              close();
              try {
                if (publisher) {
                  toast('Checking SharePoint…');
                  await publisher.check(datasets);
                }
                const fileNames = files.map((f) => f.name);
                const res = store.loadDatasets(datasets, fileNames);
                const years = uniqSorted(store.state.rows.map((r) => String(r.year)));
                V.set({ year: years[years.length - 1] || '', region: '', pic: '', cross: {}, health: null });
                toast(`Loaded ${fmt(res.rows)} rows${res.picAutoApplied ? ` · ${res.picAutoApplied} PIC fix(es) re-applied from earlier rounds` : ''}.`, 'ok', 6000);
                publisher?.publish();
              } catch (e) {
                toast((e as Error).message, 'bad', 8000);
              }
            }}
          >
            {publisher ? 'Publish' : 'Load'} {fmt(totalRows)} rows
          </button>
        </footer>
      </div>
    </div>
  ));
}

export { closeModal };
