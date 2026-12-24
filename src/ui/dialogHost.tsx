/** Global single-modal / single-drawer host, so any component can open a dialog without prop drilling. */
import { useEffect, useState, type ReactNode } from 'react';
import { createEmitter } from '../logic/util';

type Renderer = ((close: () => void) => ReactNode) | null;
// Wrapped in {fn} because React's setState/useState special-case a bare function argument
// (treating it as an updater / lazy initializer) instead of storing it as state.
interface Boxed {
  fn: Renderer;
}

let modalRenderer: Renderer = null;
const modalBus = createEmitter<Boxed>();
export function openModal(render: (close: () => void) => ReactNode) {
  modalRenderer = render;
  modalBus.emit('change', { fn: modalRenderer });
}
export const isModalOpen = () => modalRenderer !== null;
export function closeModal() {
  modalRenderer = null;
  modalBus.emit('change', { fn: modalRenderer });
}
export function ModalHost() {
  const [{ fn: renderer }, setRenderer] = useState<Boxed>({ fn: modalRenderer });
  useEffect(() => {
    const off = modalBus.on('change', setRenderer);
    return () => { off(); };
  }, []);
  if (!renderer) return null;
  return <>{renderer(closeModal)}</>;
}

let drawerRenderer: Renderer = null;
const drawerBus = createEmitter<Boxed>();
export function openDrawer(render: (close: () => void) => ReactNode) {
  drawerRenderer = render;
  drawerBus.emit('change', { fn: drawerRenderer });
}
export function closeDrawer() {
  drawerRenderer = null;
  drawerBus.emit('change', { fn: drawerRenderer });
}
export function DrawerHost() {
  const [{ fn: renderer }, setRenderer] = useState<Boxed>({ fn: drawerRenderer });
  useEffect(() => {
    const off = drawerBus.on('change', setRenderer);
    return () => { off(); };
  }, []);
  if (!renderer) return null;
  return <>{renderer(closeDrawer)}</>;
}

const navBus = createEmitter<string>();
export function goToTab(tab: string) {
  navBus.emit('go', tab);
}
export function onNavigate(fn: (tab: string) => void) {
  return navBus.on('go', fn);
}
