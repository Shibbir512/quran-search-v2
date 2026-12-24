import { getSurahByNumber, toBanglaDigits } from './surahData';
import { normalizeArabicWordWhitespace } from './arabicTrim';

function isExpectedAyahCountValid(surahNum: number, count: number): boolean {
  const info = getSurahByNumber(surahNum);
  if (!info) return count > 0;
  return count === info.ayahCount;
}

export interface SurahAyahText {
  ayah: number;
  arabic: string;
}

export const SURAH_CACHE_SCHEMA_VERSION = 2;
export const SURAH_CACHE_DB_NAME = 'tanzim_quran_cache_v1';
export const SURAH_CACHE_STORE = 'surahs';

let offlineQulEnabled = true;
let qulDatasetPromise: Promise<Record<string, string[]>> | null = null;

/**
 * Lazy-loads the verified offline QUL Indopak Nastaleeq dataset (`data/quran_indopak_qul.json`,
 * 114 surahs / 6,236 ayahs, 0 missing cmap glyphs) once into memory via dynamic import
 * so the initial JS bundle stays small.
 */
async function loadQulDisplayDataset(): Promise<Record<string, string[]>> {
  if (!qulDatasetPromise) {
    qulDatasetPromise = import('../data/quran_indopak_qul.json').then((mod) => {
      const data = (mod as { default?: Record<string, string[]> }).default ?? mod;
      return data as Record<string, string[]>;
    });
  }
  return qulDatasetPromise;
}

/**
 * Test helper to toggle offline QUL JSON lookup (e.g. for verifying network retry fallback).
 */
export function setOfflineQulEnabledForTest(enabled: boolean): void {
  offlineQulEnabled = enabled;
}

interface StoredSurahRecord {
  surah: number;
  schemaVersion: number;
  ayahs: SurahAyahText[];
  updatedAt: number;
}

const surahCache = new Map<number, SurahAyahText[]>();
const inFlightRequests = new Map<number, Promise<SurahAyahText[]>>();

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openSurahDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(SURAH_CACHE_DB_NAME, SURAH_CACHE_SCHEMA_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SURAH_CACHE_STORE)) {
          db.createObjectStore(SURAH_CACHE_STORE, { keyPath: 'surah' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readSurahFromDb(surahNum: number): Promise<SurahAyahText[] | null> {
  const db = await openSurahDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SURAH_CACHE_STORE, 'readonly');
      const store = tx.objectStore(SURAH_CACHE_STORE);
      const req = store.get(surahNum);
      req.onsuccess = () => {
        const rec = req.result as StoredSurahRecord | undefined;
        if (
          rec &&
          rec.schemaVersion === SURAH_CACHE_SCHEMA_VERSION &&
          Array.isArray(rec.ayahs) &&
          isExpectedAyahCountValid(surahNum, rec.ayahs.length)
        ) {
          resolve(rec.ayahs);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function writeSurahToDb(surahNum: number, ayahs: SurahAyahText[]): Promise<void> {
  // W7: Never persist truncated or incomplete surahs to IndexedDB
  if (!isExpectedAyahCountValid(surahNum, ayahs.length)) return;
  const db = await openSurahDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SURAH_CACHE_STORE, 'readwrite');
      const store = tx.objectStore(SURAH_CACHE_STORE);
      const record: StoredSurahRecord = {
        surah: surahNum,
        schemaVersion: SURAH_CACHE_SCHEMA_VERSION,
        ayahs,
        updatedAt: Date.now(),
      };
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/**
 * Hydrates matching schemaVersion surah records from IndexedDB into memory cache.
 * Purges any stale records from an older schemaVersion automatically.
 */
export async function hydrateSurahCacheFromDb(): Promise<number> {
  const db = await openSurahDb();
  if (!db) return 0;
  return new Promise((resolve) => {
    let loaded = 0;
    try {
      const tx = db.transaction(SURAH_CACHE_STORE, 'readwrite');
      const store = tx.objectStore(SURAH_CACHE_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const records = (req.result || []) as StoredSurahRecord[];
        for (const rec of records) {
          if (
            rec &&
            rec.schemaVersion === SURAH_CACHE_SCHEMA_VERSION &&
            Array.isArray(rec.ayahs) &&
            isExpectedAyahCountValid(rec.surah, rec.ayahs.length)
          ) {
            surahCache.set(rec.surah, rec.ayahs);
            loaded++;
          } else if (rec && typeof rec.surah === 'number') {
            store.delete(rec.surah);
          }
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(loaded);
      };
      tx.onerror = () => {
        db.close();
        resolve(loaded);
      };
    } catch {
      db.close();
      resolve(loaded);
    }
  });
}

/**
 * Clears both the in-memory and IndexedDB surah caches ("ক্যাশ রিফ্রেশ করুন").
 */
export async function clearSurahCache(): Promise<void> {
  surahCache.clear();
  inFlightRequests.clear();
  const db = await openSurahDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SURAH_CACHE_STORE, 'readwrite');
      tx.objectStore(SURAH_CACHE_STORE).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/**
 * Returns cache stats for diagnostics / UI badge.
 */
export async function getSurahCacheInfo(): Promise<{
  count: number;
  schemaVersion: number;
}> {
  const db = await openSurahDb();
  if (!db) {
    return { count: surahCache.size, schemaVersion: SURAH_CACHE_SCHEMA_VERSION };
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SURAH_CACHE_STORE, 'readonly');
      const req = tx.objectStore(SURAH_CACHE_STORE).getAll();
      req.onsuccess = () => {
        const records = (req.result || []) as StoredSurahRecord[];
        const validCount = records.filter(
          (r) =>
            r &&
            r.schemaVersion === SURAH_CACHE_SCHEMA_VERSION &&
            Array.isArray(r.ayahs) &&
            r.ayahs.length > 0
        ).length;
        resolve({
          count: Math.max(validCount, surahCache.size),
          schemaVersion: SURAH_CACHE_SCHEMA_VERSION,
        });
      };
      req.onerror = () =>
        resolve({ count: surahCache.size, schemaVersion: SURAH_CACHE_SCHEMA_VERSION });
      tx.oncomplete = () => db.close();
    } catch {
      db.close();
      resolve({ count: surahCache.size, schemaVersion: SURAH_CACHE_SCHEMA_VERSION });
    }
  });
}

/**
 * Test helper to seed or clear the in-memory surah cache cleanly.
 */
export function setCachedSurahVersesForTest(surahNum: number, ayahs: SurahAyahText[] | null): void {
  if (ayahs === null) surahCache.delete(surahNum);
  else surahCache.set(surahNum, ayahs);
}

async function fetchWithTimeout(url: string, timeoutMs = 12000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches and caches all ayahs of a surah in Indo-Pak script from api.alquran.cloud.
 * Checks memory cache -> IndexedDB (schemaVersion-validated) -> network with retries.
 */
export async function fetchSurahVerses(surahNum: number, maxRetries = 3): Promise<SurahAyahText[]> {
  const cached = surahCache.get(surahNum);
  if (cached) return cached;

  const pending = inFlightRequests.get(surahNum);
  if (pending) return pending;

  const promise = (async () => {
    // 0. Primary offline source: QUL Indopak Nastaleeq JSON (0 missing cmap glyphs, zero API fetch)
    if (offlineQulEnabled) {
      try {
        const qulData = await loadQulDisplayDataset();
        const ayahsArr = qulData[String(surahNum)];
        if (Array.isArray(ayahsArr) && isExpectedAyahCountValid(surahNum, ayahsArr.length)) {
          const parsed: SurahAyahText[] = ayahsArr.map((text, idx) => ({
            ayah: idx + 1,
            arabic: normalizeArabicWordWhitespace(String(text || '')),
          }));
          surahCache.set(surahNum, parsed);
          return parsed;
        }
      } catch {
        // Fall through cleanly to IndexedDB / network fallback if lazy chunk cannot load
      }
    }

    // 1. Check persistent IndexedDB cache (validated against SURAH_CACHE_SCHEMA_VERSION)
    const fromDb = await readSurahFromDb(surahNum);
    if (fromDb && fromDb.length > 0) {
      surahCache.set(surahNum, fromDb);
      return fromDb;
    }

    // 2. Fetch from api.alquran.cloud with timeout + retry backoff
    const url = `https://api.alquran.cloud/v1/surah/${surahNum}/quran-indopak`;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const response = await fetchWithTimeout(url, 12000);
        if (!response.ok) {
          throw new Error(
            `সার্ভার থেকে সূরা ${toBanglaDigits(surahNum)} লোড করা যায়নি (HTTP ${response.status})।`
          );
        }

        const data = await response.json();
        if (data.code !== 200 || !Array.isArray(data.data?.ayahs) || data.data.ayahs.length === 0) {
          throw new Error('কুরআন API থেকে সঠিক ডাটা পাওয়া যায়নি।');
        }

        const parsed: SurahAyahText[] = data.data.ayahs.map((ayah: any) => ({
          ayah: Number(ayah.numberInSurah),
          arabic: normalizeArabicWordWhitespace(String(ayah.text || '')),
        }));

        // W7: Reject truncated API responses before caching in memory or IndexedDB
        const expected = getSurahByNumber(surahNum);
        if (expected && parsed.length !== expected.ayahCount) {
          throw new Error(
            `সূরা ${toBanglaDigits(surahNum)}-এর অসম্পূর্ণ আয়াত পাওয়া গেছে (${toBanglaDigits(parsed.length)}/${toBanglaDigits(expected.ayahCount)})।`
          );
        }

        surahCache.set(surahNum, parsed);
        await writeSurahToDb(surahNum, parsed);
        return parsed;
      } catch (err) {
        lastError = err;
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 350 * attempt));
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(`সূরা ${toBanglaDigits(surahNum)} লোড করা যায়নি।`);
  })();

  inFlightRequests.set(surahNum, promise);
  try {
    return await promise;
  } finally {
    inFlightRequests.delete(surahNum);
  }
}

/**
 * Pre-fetches a set of unique surah numbers with bounded concurrency.
 */
export async function prefetchSurahs(
  surahNumbers: number[],
  concurrency = 4,
  onProgress?: (loaded: number, total: number) => void
): Promise<{ loaded: number; failedSurahs: number[] }> {
  const unique = Array.from(new Set(surahNumbers)).filter((n) => !surahCache.has(n));
  const total = unique.length;
  if (total === 0) {
    onProgress?.(0, 0);
    return { loaded: 0, failedSurahs: [] };
  }

  let cursor = 0;
  let completed = 0;
  const failedSurahs: number[] = [];

  const workers = Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (cursor < total) {
      const idx = cursor++;
      const sNum = unique[idx];
      try {
        await fetchSurahVerses(sNum);
      } catch {
        failedSurahs.push(sNum);
      } finally {
        completed++;
        onProgress?.(completed, total);
      }
    }
  });

  await Promise.all(workers);
  return { loaded: total - failedSurahs.length, failedSurahs };
}

/**
 * Builds combined Arabic text for a contiguous ayah range using cached/fetched surah verses.
 */
export async function fetchAyahRangeText(
  surahNum: number,
  fromAyah: number,
  toAyah: number
): Promise<string> {
  const ayahs = await fetchSurahVerses(surahNum);
  return ayahs
    .filter((a) => a.ayah >= fromAyah && a.ayah <= toAyah)
    .map((a) => a.arabic)
    .join(' ۝ ');
}

/**
 * Synchronously returns cached verses for a surah, if already loaded.
 */
export function getCachedSurahVerses(surahNum: number): SurahAyahText[] | null {
  return surahCache.get(surahNum) ?? null;
}

/**
 * Synchronously builds combined Arabic text from already-cached surah verses.
 */
export function getCachedAyahRangeText(
  surahNum: number,
  fromAyah: number,
  toAyah: number
): string | null {
  const ayahs = surahCache.get(surahNum);
  if (!ayahs) return null;
  const matched = ayahs
    .filter((a) => a.ayah >= fromAyah && a.ayah <= toAyah)
    .map((a) => a.arabic);
  return matched.length > 0 ? matched.join(' ۝ ') : null;
}
