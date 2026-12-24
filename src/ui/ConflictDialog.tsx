/** "Two people changed this row": choose Theirs or Mine, for the whole row or value by value. */
import { useEffect, useState } from 'react';
import { fmt } from '../logic/util';
import type { Side } from '../logic/merge';
import type { Provider } from '../data/providers/types';
import { store } from '../data/store';
import { Modal, toast } from './common';
import { openModal } from './dialogHost';

type Source = Pick<Provider, 'conflicts' | 'onConflicts' | 'resolveConflict'>;

const show = (v: string | number) => (typeof v === 'number' ? fmt(v, 3) : v || '(empty)');

export function openConflictDialog(source: Source) {
  openModal((close) => <ConflictDialog source={source} close={close} />);
}

function ConflictDialog({ source, close }: { source: Source; close: () => void }) {
  const [list, setList] = useState(source.conflicts());
  const [picked, setPicked] = useState<Record<string, Side>>({});
  useEffect(() => source.onConflicts(() => setList(source.conflicts())), [source]);
  useEffect(() => {
    if (!list.length) close();
  }, [list, close]);
  if (!list.length) return null;

  const c = list[0];
  const row = store.byId(c.id);
  // The values are part of the key, so if the other person changes a cell again it has to be chosen again.
  const keyOf = (i: (typeof c.items)[number]) => JSON.stringify([c.id, i.key, i.theirs]);
  const pickAll = (side: Side) => setPicked({ ...picked, ...Object.fromEntries(c.items.map((i) => [keyOf(i), side])) });
  const ready = c.items.every((i) => picked[keyOf(i)]);

  function apply() {
    const choices = Object.fromEntries(c.items.map((i) => [i.key, picked[keyOf(i)]]));
    if (source.resolveConflict(c.id, choices)) toast('Saved your choice.', 'ok');
    else toast('This row changed again. Please check it once more.', 'warn', 6000);
  }

  return (
    <Modal
      title={list.length > 1 ? `Edited by two people (${list.length} rows left)` : 'Edited by two people'}
      onClose={close}
      footer={
        <>
          <button type="button" className="btn" onClick={close}>Decide later</button>
          <button type="button" className="btn primary" disabled={!ready} onClick={apply}>Save choice</button>
        </>
      }
    >
      <p>
        {c.by ? <b>{c.by}</b> : 'Another user'} changed the same {c.items.length > 1 ? 'values' : 'value'} as you. Choose which to keep. Your
        edit to this row is not saved until you do.
      </p>
      {row ? (
        <div className="kv small" style={{ marginBottom: 12 }}>
          <div>Customer</div>
          <div>{[row.custCode, row.buyer].filter(Boolean).join(' · ')}</div>
          <div>Material</div>
          <div>{[row.material, row.desc].filter(Boolean).join(' · ')}</div>
          <div>Row</div>
          <div>{[row.region, row.year, row.priority, row.pic].join(' · ')}</div>
        </div>
      ) : null}
      <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
        <button type="button" className="btn sm" onClick={() => pickAll('theirs')}>All theirs</button>
        <button type="button" className="btn sm" onClick={() => pickAll('mine')}>All mine</button>
      </div>
      <table className="t">
        <thead>
          <tr>
            <th>Field</th>
            <th>Theirs</th>
            <th>Mine</th>
          </tr>
        </thead>
        <tbody>
          {c.items.map((i) => (
            <tr key={i.key}>
              <td>{i.label}</td>
              {(['theirs', 'mine'] as const).map((side) => (
                <td key={side}>
                  <label style={{ cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name={keyOf(i)}
                      checked={picked[keyOf(i)] === side}
                      onChange={() => setPicked({ ...picked, [keyOf(i)]: side })}
                    />{' '}
                    {show(i[side])}
                  </label>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}
