/** Singleton store instance for the local-demo UI (one browser tab = one workspace). */
import { createStore } from '../logic/store';

export const store = createStore();
export type { Draft } from '../logic/store';
