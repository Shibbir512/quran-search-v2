import type { PaperInput } from './questionService';
import type { DecadeMode, QuestionHistoryRecord } from './mushafTypes';
import { CHECKPOINTS_STORE, openTanzimBulkStore } from './tanzimBulkDb';

export interface BulkDraftItem {
  index: number;
  docId: string;
  paper: PaperInput;
  /** Policy metadata preserved for preview, regeneration, and history recording */
  meta: {
    decadeMode: DecadeMode;
    examCenterCode: string;
    examCenterName: string;
    markaz: string;
    marhala: string;
    paraGroup: string;
    q1Summary: string;
    q2Summary: string;
    q3Summary: string;
    q1PrintPage?: number;
    q2PrintPage?: number;
    q3PrintPage?: number;
    q1Lines: number;
    q2Lines: number;
    q3Lines: number;
    difficultyProfile: string;
    mutashabihatCount: number;
    mutashabihatNote?: string;
    verificationStatus: 'verified' | 'sample';
    seedUsed: number;
    historyRecords: QuestionHistoryRecord[];
  };
}

export interface BulkCheckpoint {
  batchId: string;
  ownerId: string;
  createdAtIso: string;
  updatedAtIso: string;
  approved: boolean;
  decadeMode: DecadeMode;
  examTitle: string;
  items: BulkDraftItem[];
  committedDocIds: string[];
  failedChunks: Array<{ chunkIndex: number; startIdx: number; endIdx: number; error: string }>;
}

export interface CheckpointSaveResult {
  saved: boolean;
  storage: 'indexeddb' | 'localstorage' | 'none';
  error?: string;
}

const CHECKPOINT_KEY = 'active_bulk_checkpoint_v1';
const FALLBACK_LS_KEY = 'tanzim_bulk_checkpoint_meta_v1';
const checkpointKeyForBatch = (batchId?: string) =>
  batchId ? `bulk_checkpoint_${batchId}` : CHECKPOINT_KEY;

/**
 * Persists a crash-safe bulk checkpoint keyed by `checkpoint.batchId` (and updates
 * the latest active pointer) using the shared unified IndexedDB store.
 * Surfaces real storage failures to callers instead of silently swallowing errors.
 */
export async function saveBulkCheckpoint(
  checkpoint: BulkCheckpoint
): Promise<CheckpointSaveResult> {
  let idbError: string | undefined;
  try {
    const db = await openTanzimBulkStore();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CHECKPOINTS_STORE, 'readwrite');
      const store = tx.objectStore(CHECKPOINTS_STORE);
      store.put(checkpoint, checkpointKeyForBatch(checkpoint.batchId));
      store.put(checkpoint, CHECKPOINT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Checkpoint write failed'));
    });
    db.close();
    return { saved: true, storage: 'indexeddb' };
  } catch (err) {
    idbError = err instanceof Error ? err.message : String(err || 'IndexedDB checkpoint error');
  }

  try {
    if (checkpoint.items.length <= 250 && typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(checkpoint));
      return { saved: true, storage: 'localstorage', error: idbError };
    }
  } catch (lsErr) {
    const lsMsg = lsErr instanceof Error ? lsErr.message : String(lsErr);
    return {
      saved: false,
      storage: 'none',
      error: `চেকপয়েন্ট সংরক্ষণ ব্যর্থ হয়েছে: ${idbError || ''} / ${lsMsg}`.trim(),
    };
  }

  return {
    saved: false,
    storage: 'none',
    error: `চেকপয়েন্ট সংরক্ষণ ব্যর্থ হয়েছে (IndexedDB: ${idbError || 'অনুপলব্ধ'})। বড় ব্যাচ সেভের আগে ব্রাউজার স্টোরেজ খালি করুন।`,
  };
}

export async function loadBulkCheckpoint(
  ownerId: string,
  batchId?: string
): Promise<BulkCheckpoint | null> {
  try {
    const db = await openTanzimBulkStore();
    const record = await new Promise<BulkCheckpoint | null>((resolve, reject) => {
      const tx = db.transaction(CHECKPOINTS_STORE, 'readonly');
      const req = tx.objectStore(CHECKPOINTS_STORE).get(checkpointKeyForBatch(batchId));
      req.onsuccess = () => resolve((req.result as BulkCheckpoint) || null);
      req.onerror = () => reject(req.error || new Error('Checkpoint read failed'));
    });
    db.close();
    if (record && record.ownerId === ownerId && (!batchId || record.batchId === batchId)) {
      return record;
    }
  } catch {
    // Try localStorage fallback below
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(FALLBACK_LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as BulkCheckpoint;
        if (parsed && parsed.ownerId === ownerId && (!batchId || parsed.batchId === batchId)) {
          return parsed;
        }
      }
    }
  } catch {
    // Ignore corrupt fallback JSON
  }
  return null;
}

export async function clearBulkCheckpoint(batchId?: string): Promise<void> {
  try {
    const db = await openTanzimBulkStore();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CHECKPOINTS_STORE, 'readwrite');
      const store = tx.objectStore(CHECKPOINTS_STORE);
      if (batchId) {
        store.delete(checkpointKeyForBatch(batchId));
      }
      store.delete(CHECKPOINT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Checkpoint delete failed'));
    });
    db.close();
  } catch (err) {
    console.warn('clearBulkCheckpoint IndexedDB warning:', err);
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(FALLBACK_LS_KEY);
    }
  } catch {
    // Ignore
  }
}
