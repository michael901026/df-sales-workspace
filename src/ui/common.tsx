/** UI primitives: toasts, modal dialogs, drawer, select-with-"other". Ported from ui__common.js. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createEmitter } from '../logic/util';

// ---------- toasts ----------
interface Toast {
  id: number;
  msg: string;
  kind: '' | 'ok' | 'bad' | 'warn';
}
let toasts: Toast[] = [];
let toastSeq = 0;
const toastBus = createEmitter<Toast[]>();

export function toast(msg: string, kind: Toast['kind'] = '', ms = 4000) {
  const t: Toast = { id: ++toastSeq, msg, kind };
  toasts = [...toasts, t];
  toastBus.emit('change', toasts);
  setTimeout(() => {
    toasts = toasts.filter((x) => x.id !== t.id);
    toastBus.emit('change', toasts);
  }, ms);
}

export function ToastHost() {
  const [list, setList] = useState<Toast[]>(toasts);
  useEffect(() => {
    const off = toastBus.on('change', setList);
    return () => { off(); };
  }, []);
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} role="status">
          {t.msg}
        </div>
      ))}
    </div>
  );
}

// ---------- modal ----------
export function Modal({
  title,
  children,
  footer,
  narrow,
  onClose,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  narrow?: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`modal ${narrow ? 'narrow' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="btn ghost" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </header>
        <div className="body">{children}</div>
        {footer ? <footer>{footer}</footer> : null}
      </div>
    </div>
  );
}

export function useConfirm() {
  const [state, setState] = useState<{ title: string; message: string; okLabel: string; resolve: (v: boolean) => void } | null>(null);
  const confirmBox = (title: string, message: string, okLabel = 'Confirm') =>
    new Promise<boolean>((resolve) => setState({ title, message, okLabel, resolve }));
  const node = state ? (
    <Modal
      title={state.title}
      narrow
      onClose={() => {
        state.resolve(false);
        setState(null);
      }}
      footer={
        <>
          <button
            type="button"
            className="btn"
            onClick={() => {
              state.resolve(false);
              setState(null);
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              state.resolve(true);
              setState(null);
            }}
          >
            {state.okLabel}
          </button>
        </>
      }
    >
      <p>{state.message}</p>
    </Modal>
  ) : null;
  return { confirmBox, node };
}

// ---------- drawer ----------
export function Drawer({ children }: { children: ReactNode }) {
  return (
    <aside className="drawer" aria-label="Row details">
      {children}
    </aside>
  );
}

// ---------- options ----------
export interface Opt {
  value: string;
  label: string;
}
export function toOpts(list: Array<string | Opt>): Opt[] {
  return list.map((o) => (typeof o === 'object' ? o : { value: o, label: o }));
}
export function renderOptions(list: Array<string | Opt>, blank?: string) {
  return (
    <>
      {blank != null ? <option value="">{blank}</option> : null}
      {toOpts(list).map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </>
  );
}

// ---------- select + "Other…" ----------
export function SelectOther({
  list,
  value,
  onChange,
  required,
}: {
  list: string[];
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
}) {
  const known = list.includes(value) || !value;
  const [other, setOther] = useState(!known);
  const [txt, setTxt] = useState(known ? '' : value);
  const txtRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const k = list.includes(value) || !value;
    setOther(!k);
    setTxt(k ? '' : value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div className="so">
      <select
        required={required}
        value={other ? '__other' : value}
        onChange={(e) => {
          if (e.target.value === '__other') {
            setOther(true);
            onChange(txt);
            setTimeout(() => txtRef.current?.focus(), 0);
          } else {
            setOther(false);
            onChange(e.target.value);
          }
        }}
      >
        {renderOptions(list, '— select —')}
        <option value="__other">Other…</option>
      </select>
      <input
        ref={txtRef}
        className={other ? '' : 'hidden'}
        placeholder="Type new value"
        value={txt}
        style={{ marginTop: 4 }}
        onChange={(e) => {
          setTxt(e.target.value);
          onChange(e.target.value);
        }}
      />
    </div>
  );
}
