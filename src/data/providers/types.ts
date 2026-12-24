import type { ConflictItem, Side } from '../../logic/merge';
import type { Dataset, User } from '../../logic/types';

export interface InitResult {
  ok: boolean;
  reason?: string;
  user?: User;
}

/** A row two people changed at the same time, waiting for this user to choose. */
export interface RowConflict {
  id: string;
  /** Who made the other change, if SharePoint says. */
  by: string;
  items: ConflictItem[];
}

export interface PublishProgress {
  round: string;
  done: number;
  total: number;
}

/** Common interface for the shared data backend. */
export interface Provider {
  name: string;
  label: string;
  /** Resolve the signed-in user's role/PIC from DF_Users. */
  init(): Promise<InitResult>;
  /** Load the current round into the store. */
  load(): Promise<void>;
  /**
   * Push unsaved changes. Anything not confirmed by the backend stays marked as
   * unsaved in the store. Throws if something could not be saved, so the caller can retry.
   */
  save(): Promise<void>;
  /** Admin-only: may these files be published? Throws the reason if not. Call before replacing the workspace. */
  checkPublish(datasets: Dataset[]): Promise<void>;
  /** Admin-only: upload the round now in the store, or carry on with an interrupted upload. */
  publishRound(onProgress?: (p: PublishProgress) => void): Promise<void>;
  /** An upload that has started but not finished. */
  unfinishedPublish(): PublishProgress | null;
  /** Pull other users' changes. Returns true if an admin has published a different round. */
  poll(): Promise<boolean>;
  conflicts(): RowConflict[];
  onConflicts(fn: () => void): () => void;
  /** Settle a conflict. Returns false if the row changed again and needs another look. */
  resolveConflict(id: string, choices: Record<string, Side>): boolean;
  /** Forget everything held for this session. */
  clear(): void;
}
