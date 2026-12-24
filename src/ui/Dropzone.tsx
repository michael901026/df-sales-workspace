import { useRef, useState } from 'react';
import { hasSharePointConfig } from '../logic/config';
import { handleFiles } from './upload';

export function Dropzone({ compact }: { compact?: boolean }) {
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div
      className={`drop ${over ? 'over' : ''}`}
      style={compact ? { padding: 18 } : undefined}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        handleFiles([...e.dataTransfer.files]);
      }}
    >
      {compact ? (
        <>
          <label className="btn primary">
            Choose DF files
            <input ref={inputRef} type="file" accept=".xlsx,.xlsm,.xls" multiple hidden onChange={(e) => e.target.files && handleFiles([...e.target.files])} />
          </label>{' '}
          <span className="small muted">or drop them here</span>
        </>
      ) : (
        <>
          <p><b>Drop .xlsx files here</b> or</p>
          <label className="btn primary">
            Choose files
            <input ref={inputRef} type="file" accept=".xlsx,.xlsm,.xls" multiple hidden onChange={(e) => e.target.files && handleFiles([...e.target.files])} />
          </label>
          <p className="small muted">{hasSharePointConfig()
              ? 'You can check the totals first. Publishing then uploads the rows to SharePoint for everyone.'
              : 'Files are read in your browser and kept in this browser only.'}</p>
        </>
      )}
    </div>
  );
}
