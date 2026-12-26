/**
 * Dedicated browser-only IndexedDB store for Markaz Bulk Generator auto-drafts
 * and per-paper examiner review checkmarks (`reviewedDocIds`).
 *
 * - Strictly 100% browser-local (never touches Firestore, schemas, or rules).
 * - Uses its own dedicated database (`tanzim_markaz_drafts_v1`) so existing
 *   `BulkGenerator` checkpoints in `tanzim_bulk_store` remain completely untouched.
 * - Scoped strictly by `ownerId` so different signed-in accounts on the same
 *   browser can never see each other's drafts.
 * - Automatically caps stored drafts to the 10 most recent per `ownerId`.
 */
import type { PaperInput } from './questionService';
import type { MarkazGeneratedPaper } from './markazFairnessEngine';

export const MARKAZ_DRAFTS_DB_NAME = 'tanzim_markaz_drafts_v1';
export const MARKAZ_DRAFTS_DB_VERSION = 1;
export const MARKAZ_DRAFTS_STORE = 'drafts';
export const MAX_MARKAZ_DRAFTS_PER_OWNER = 10;

export interface MarkazDraftPaperItem {
  index: number;
  docId: string;
  paper: PaperInput;
  generated: MarkazGeneratedPaper;
}

export interface MarkazLocalDraft {
  batchId: string;
  ownerId: string;
  markazCode?: string;
  markazName: string;
  selectedZone?: string;
  division: string;
  marhala: string;
  paraGroup: string;
  examTitle: string;
  createdAtIso: string;
  updatedAtIso: string;
  papers: MarkazDraftPaperItem[];
  committedDocIds: string[];
  reviewedDocIds: string[];
  approvedToSave?: boolean;
}

export interface MarkazDraftSaveResult {
  saved: boolean;
  prunedCount?: number;
  error?: string;
}

export interface MarkazDraftStorageBackend {
  get(batchId: string): Promise<unknown>;
  getAll(): Promise<unknown[]>;
  put(record: MarkazLocalDraft): Promise<void>;
  delete(batchId: string): Promise<void>;
}

export interface MarkazDraftStoreOptions {
  backend?: MarkazDraftStorageBackend;
  idbFactory?: IDBFactory;
  maxPerOwner?: number;
}

function isValidDraftRecord(raw: unknown): raw is MarkazLocalDraft {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Record<string, unknown>;
  return (
    typeof r.batchId === 'string' &&
    r.batchId.trim().length > 0 &&
    typeof r.ownerId === 'string' &&
    r.ownerId.trim().length > 0 &&
    typeof r.markazName === 'string' &&
    typeof r.updatedAtIso === 'string' &&
    Array.isArray(r.papers) &&
    Array.isArray(r.committedDocIds) &&
    Array.isArray(r.reviewedDocIds)
  );
}

function openMarkazDraftsDb(idbFactory?: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const idb =
      idbFactory ??
      (typeof window !== 'undefined' && window.indexedDB ? window.indexedDB : undefined);
    if (!idb) {
      reject(new Error('IndexedDB এই ব্রাউজারে অনুপলব্ধ।'));
      return;
    }

    const req = idb.open(MARKAZ_DRAFTS_DB_NAME, MARKAZ_DRAFTS_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(MARKAZ_DRAFTS_STORE)) {
        const store = db.createObjectStore(MARKAZ_DRAFTS_STORE, { keyPath: 'batchId' });
        store.createIndex('by_owner', 'ownerId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB খোলা যায়নি।'));
    req.onblocked = () => reject(new Error('অন্য ট্যাবে IndexedDB লক হয়ে আছে।'));
  });
}

function createIdbBackend(idbFactory?: IDBFactory): MarkazDraftStorageBackend {
  return {
    async get(batchId: string) {
      const db = await openMarkazDraftsDb(idbFactory);
      try {
        return await new Promise<unknown>((resolve, reject) => {
          const tx = db.transaction(MARKAZ_DRAFTS_STORE, 'readonly');
          const req = tx.objectStore(MARKAZ_DRAFTS_STORE).get(batchId);
          req.onsuccess = () => resolve(req.result ?? null);
          req.onerror = () => reject(req.error || new Error('ড্রাফট পড়া যায়নি।'));
        });
      } finally {
        db.close();
      }
    },
    async getAll() {
      const db = await openMarkazDraftsDb(idbFactory);
      try {
        return await new Promise<unknown[]>((resolve, reject) => {
          const tx = db.transaction(MARKAZ_DRAFTS_STORE, 'readonly');
          const req = tx.objectStore(MARKAZ_DRAFTS_STORE).getAll();
          req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
          req.onerror = () => reject(req.error || new Error('ড্রাফট তালিকা পড়া যায়নি।'));
        });
      } finally {
        db.close();
      }
    },
    async put(record: MarkazLocalDraft) {
      const db = await openMarkazDraftsDb(idbFactory);
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(MARKAZ_DRAFTS_STORE, 'readwrite');
          tx.objectStore(MARKAZ_DRAFTS_STORE).put(record);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error('ড্রাফট সংরক্ষণ ব্যর্থ হয়েছে।'));
          tx.onabort = () => reject(tx.error || new Error('স্টোরেজ কোটা পূর্ণ বা বাতিল হয়েছে।'));
        });
      } finally {
        db.close();
      }
    },
    async delete(batchId: string) {
      const db = await openMarkazDraftsDb(idbFactory);
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(MARKAZ_DRAFTS_STORE, 'readwrite');
          tx.objectStore(MARKAZ_DRAFTS_STORE).delete(batchId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error('ড্রাফট মুছে ফেলা যায়নি।'));
        });
      } finally {
        db.close();
      }
    },
  };
}

function getBackend(options?: MarkazDraftStoreOptions): MarkazDraftStorageBackend {
  return options?.backend ?? createIdbBackend(options?.idbFactory);
}

function formatStorageErrorBn(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown storage error');
  if (/quota/i.test(raw)) {
    return 'ব্রাউজার স্টোরেজ (IndexedDB) পূর্ণ হয়ে গেছে। পুরোনো ড্রাফট মুছে জায়গা খালি করুন।';
  }
  return `ব্রাউজার অটো-ড্রাফট সংরক্ষণ ব্যর্থ হয়েছে: ${raw}`;
}

function sortByUpdatedDesc(drafts: MarkazLocalDraft[]): MarkazLocalDraft[] {
  return [...drafts].sort((a, b) => {
    const tA = Date.parse(a.updatedAtIso) || 0;
    const tB = Date.parse(b.updatedAtIso) || 0;
    if (tB !== tA) return tB - tA;
    return b.batchId.localeCompare(a.batchId);
  });
}

/**
 * Saves or updates a single Markaz draft and automatically prunes older drafts
 * belonging to the same `ownerId` so at most `maxPerOwner` (default 10) remain.
 */
export async function saveMarkazDraft(
  draft: MarkazLocalDraft,
  options?: MarkazDraftStoreOptions
): Promise<MarkazDraftSaveResult> {
  if (!draft.batchId || !draft.ownerId) {
    return { saved: false, error: 'ড্রাফট সংরক্ষণে batchId বা ownerId অনুপস্থিত।' };
  }

  const maxPerOwner = Math.max(1, options?.maxPerOwner ?? MAX_MARKAZ_DRAFTS_PER_OWNER);
  const backend = getBackend(options);

  try {
    const normalized: MarkazLocalDraft = {
      ...draft,
      committedDocIds: Array.from(new Set(draft.committedDocIds)),
      reviewedDocIds: Array.from(new Set(draft.reviewedDocIds)),
      updatedAtIso: draft.updatedAtIso || new Date().toISOString(),
      createdAtIso: draft.createdAtIso || new Date().toISOString(),
    };

    await backend.put(normalized);

    // Enforce per-owner cap without affecting any other ownerId's drafts
    let prunedCount = 0;
    try {
      const all = await backend.getAll();
      const ownerDrafts = sortByUpdatedDesc(
        all.filter((r): r is MarkazLocalDraft => isValidDraftRecord(r) && r.ownerId === draft.ownerId)
      );
      if (ownerDrafts.length > maxPerOwner) {
        const toPrune = ownerDrafts.slice(maxPerOwner);
        for (const old of toPrune) {
          await backend.delete(old.batchId);
          prunedCount++;
        }
      }
    } catch {
      // Pruning failure shouldn't fail the primary save that already committed
    }

    return { saved: true, prunedCount };
  } catch (err) {
    return { saved: false, error: formatStorageErrorBn(err) };
  }
}

/**
 * Lists all valid drafts for `ownerId`, sorted by `updatedAtIso` descending.
 * Safely skips corrupted records and strictly isolates by `ownerId`.
 */
export async function listMarkazDrafts(
  ownerId: string,
  options?: MarkazDraftStoreOptions
): Promise<MarkazLocalDraft[]> {
  if (!ownerId) return [];
  const backend = getBackend(options);
  try {
    const all = await backend.getAll();
    const validForOwner = all.filter(
      (r): r is MarkazLocalDraft => isValidDraftRecord(r) && r.ownerId === ownerId
    );
    return sortByUpdatedDesc(validForOwner);
  } catch {
    return [];
  }
}

/**
 * Loads a single draft by `batchId`, returning `null` if missing, corrupted,
 * or owned by a different `ownerId`.
 */
export async function loadMarkazDraft(
  ownerId: string,
  batchId: string,
  options?: MarkazDraftStoreOptions
): Promise<MarkazLocalDraft | null> {
  if (!ownerId || !batchId) return null;
  const backend = getBackend(options);
  try {
    const rec = await backend.get(batchId);
    if (!isValidDraftRecord(rec)) return null;
    if (rec.ownerId !== ownerId) return null;
    return rec;
  } catch {
    return null;
  }
}

/**
 * Deletes a single draft by `batchId`.
 */
export async function deleteMarkazDraft(
  batchId: string,
  options?: MarkazDraftStoreOptions
): Promise<{ deleted: boolean; error?: string }> {
  if (!batchId) return { deleted: false };
  const backend = getBackend(options);
  try {
    await backend.delete(batchId);
    return { deleted: true };
  } catch (err) {
    return { deleted: false, error: formatStorageErrorBn(err) };
  }
}

/**
 * Deletes all stored drafts belonging strictly to `ownerId`.
 */
export async function clearAllMarkazDrafts(
  ownerId: string,
  options?: MarkazDraftStoreOptions
): Promise<{ deletedCount: number; error?: string }> {
  if (!ownerId) return { deletedCount: 0 };
  const backend = getBackend(options);
  try {
    const all = await backend.getAll();
    const ownerDrafts = all.filter(
      (r): r is MarkazLocalDraft => isValidDraftRecord(r) && r.ownerId === ownerId
    );
    let deletedCount = 0;
    for (const d of ownerDrafts) {
      await backend.delete(d.batchId);
      deletedCount++;
    }
    return { deletedCount };
  } catch (err) {
    return { deletedCount: 0, error: formatStorageErrorBn(err) };
  }
}
