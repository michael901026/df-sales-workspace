/** React binding for the singleton store: re-renders subscribers on any store event. */
import { useSyncExternalStore } from 'react';
import { store } from './store';

let version = {};
store.on('change', () => {
  version = {};
});
store.on('loaded', () => {
  version = {};
});
store.on('user', () => {
  version = {};
});

/** Subscribes the calling component to the store and returns its live state object. */
export function useStoreState() {
  useSyncExternalStore(
    (cb) => {
      const offs = [store.on('change', cb), store.on('loaded', cb), store.on('user', cb)];
      return () => offs.forEach((off) => off());
    },
    () => version
  );
  return store.state;
}

/** Opaque token that changes identity whenever the store changes — use as a memo/effect dependency. */
export function getStoreVersion(): unknown {
  return version;
}
