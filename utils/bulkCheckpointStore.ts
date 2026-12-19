import type { PaperInput } from './questionService';
import type { DecadeMode, QuestionHistoryRecord } from './mushafTypes';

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

const DB_NAME = 'tanzim_bulk_store';
const STORE_NAME = 'checkpoints';
const CHECKPOINT_KEY = 'active_bulk_checkpoint_v1';
const FALLBACK_LS_KEY = 'tanzim_bulk_checkpoint_meta_v1';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

export async function saveBulkCheckpoint(checkpoint: BulkCheckpoint): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(checkpoint, CHECKPOINT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Checkpoint write failed'));
    });
    db.close();
  } catch {
    try {
      // Fallback for small batches if IndexedDB is blocked
      if (checkpoint.items.length <= 250 && typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(checkpoint));
      }
    } catch {
      // Ignore storage quota failure
    }
  }
}

export async function loadBulkCheckpoint(ownerId: string): Promise<BulkCheckpoint | null> {
  try {
    const db = await openDb();
    const record = await new Promise<BulkCheckpoint | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(CHECKPOINT_KEY);
      req.onsuccess = () => resolve((req.result as BulkCheckpoint) || null);
      req.onerror = () => reject(req.error || new Error('Checkpoint read failed'));
    });
    db.close();
    if (record && record.ownerId === ownerId) return record;
  } catch {
    // Try localStorage fallback
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(FALLBACK_LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as BulkCheckpoint;
        if (parsed && parsed.ownerId === ownerId) return parsed;
      }
    }
  } catch {
    // Ignore parse failures
  }
  return null;
}

export async function clearBulkCheckpoint(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(CHECKPOINT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Checkpoint delete failed'));
    });
    db.close();
  } catch {
    // Ignore
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(FALLBACK_LS_KEY);
    }
  } catch {
    // Ignore
  }
}
