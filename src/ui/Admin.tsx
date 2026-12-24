/** Admin panel: upload, master data export/import, rules summary, clear local data. Ported from ui__app.js renderAdmin. */
import { useRef } from 'react';
import * as XLSX from 'xlsx';
import { fmt, MONTHS, stamp } from '../logic/util';
import { config } from '../logic/config';
import * as rules from '../logic/rules';
import { exportMasters, readMasters } from '../logic/exporter';
import { store } from '../data/store';
import { useStoreState } from '../data/useStore';
import { toast, useConfirm } from './common';
import { Dropzone } from './Dropzone';
import { downloadWorkbook } from './download';

export function Admin({ shared }: { shared: boolean }) {
  const S = useStoreState();
  const R = config.rules;
  const lp = rules.lockPoint();
  const { confirmBox, node: confirmNode } = useConfirm();
  const importRef = useRef<HTMLInputElement>(null);

  async function importMasters(file: File) {
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const m = readMasters(wb);
      store.importMasterFile(m);
      if (m.oil.size) store.importOfficialOil(m.oil);
      toast(`Imported ${m.materials.length} materials, ${Object.keys(m.picOverrides).length} PIC rules, ${m.oil.size} official oil codes.`, 'ok');
    } catch (e) {
      toast(`Import failed: ${(e as Error).message}`, 'bad');
    }
  }

  return (
    <div className="grid2">
      <div className="card">
        <h3>1 · Upload DF round</h3>
        <p className="small muted">Replaces the current workspace. Remembered PIC rules (customer → PIC) and approved master items are kept and applied to the new round.</p>
        <Dropzone compact />
      </div>
      <div className="card">
        <h3>2 · Master data</h3>
        <p className="small muted">Export the masters, edit them in Excel (e.g. add official oil codes with Source = Official, materials, customer → PIC rules), then import.</p>
        <button type="button" className="btn" onClick={() => downloadWorkbook(exportMasters(store), `DF_Masters_${stamp()}.xlsx`)}>
          Export masters
        </button>{' '}
        <label className="btn">
          Import masters
          <input ref={importRef} type="file" accept=".xlsx" hidden onChange={(e) => e.target.files?.[0] && importMasters(e.target.files[0])} />
        </label>
        <p className="small muted" style={{ marginTop: 8 }}>
          {fmt(S.masterAdds.materials.length)} approved / imported materials · {fmt(Object.keys(S.masterAdds.picOverrides).length)} remembered PIC
          rules · {fmt(S.officialOil.size)} official oil codes
        </p>
      </div>
      <div className="card">
        <h3>Rules in effect</h3>
        <div className="kv small">
          <div>Editable priorities</div>
          <div>{R.editablePriorities.join(', ')}</div>
          <div>Locked through</div>
          <div>{MONTHS[lp.month]} {lp.year} {R.lockThrough ? '(set in config)' : "(today)"}</div>
          <div>Approval needed</div>
          <div>{R.requireApproval ? 'Yes — Sales PIC changes and added rows' : 'No'}</div>
          <div>Sales edit own rows only</div>
          <div>{R.salesEditOwnRowsOnly ? 'Yes' : 'No'}</div>
          <div>Sales can add</div>
          <div>{R.salesCanAddPriorities.join(', ')}</div>
          <div>Admin can add</div>
          <div>{R.adminCanAddPriorities.join(', ')} (SO/Pipeline flagged "check in SAP")</div>
        </div>
        <p className="small muted">Change these in <code>src/logic/config.ts</code>.</p>
      </div>
      {shared ? (
        <div className="card">
          <h3>Data source</h3>
          <div className="kv small">
            <div>Mode</div>
            <div>SharePoint · shared with the team</div>
            <div>Site</div>
            <div>{config.sharepoint.siteHost}{config.sharepoint.sitePath}</div>
          </div>
        </div>
      ) : (
      <div className="card">
        <h3>Data source</h3>
        <div className="kv small">
          <div>Mode</div>
          <div>Local demo · this browser</div>
        </div>
        <div className="notice warn" style={{ marginTop: 8 }}>
          ⚠ Local mode: data stays in this browser on this computer. Other users cannot see it. Connect SharePoint for team use (see setup guide).
        </div>
        <button
          type="button"
          className="btn bad"
          onClick={async () => {
            if (await confirmBox('Clear local data', 'This removes the workspace stored in this browser. Export first if you need it.', 'Clear')) {
              localStorage.removeItem('dfw.local.v2');
              location.reload();
            }
          }}
        >
          Clear data in this browser
        </button>
      </div>
      )}
      {confirmNode}
    </div>
  );
}
