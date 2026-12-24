/**
 * Unified IndexedDB opener for `tanzim_bulk_store` (Batch 1 C6 fix).
 * Prevents VersionError between bulkCheckpointStore (previously v1) and
 * questionUsageStatsStore (previously v2) by sharing one DB version & schema.
 */
export const TANZIM_BULK_DB_NAME = 'tanzim_bulk_store';
export const TANZIM_BULK_DB_VERSION = 3;
export const CHECKPOINTS_STORE = 'checkpoints';
export const USAGE_STATS_STORE = 'usage_stats';

export function openTanzimBulkStore(idbFactory?: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const idb =
      idbFactory ??
      (typeof window !== 'undefined' && window.indexedDB ? window.indexedDB : undefined);
    if (!idb) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    const req = idb.open(TANZIM_BULK_DB_NAME, TANZIM_BULK_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CHECKPOINTS_STORE)) {
        db.createObjectStore(CHECKPOINTS_STORE);
      }
      if (!db.objectStoreNames.contains(USAGE_STATS_STORE)) {
        db.createObjectStore(USAGE_STATS_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB open blocked by another tab'));
  });
}
