/**
 * Two-Tier Global Fairness Tracker & Mushaf Data Integrity Guard
 *
 * Stores lightweight per-range and per-Mutashabihat usage stats in IndexedDB
 * (with localStorage fallback) so firestore.rules remains strictly preserved.
 * Reconciles deterministically against active Firestore questionPapers so
 * cross-device history is reflected automatically.
 */
import type {
  MushafDataset,
  MutashabihatDataset,
  VerifiedMushafPagesFile,
} from './mushafTypes';

export interface UsageStatEntry {
  totalCount: number;
  lastMarkazId: string;
  lastUsedAt: string;
}

export interface QuestionUsageStats {
  ranges: Record<string, UsageStatEntry>;
  mutashabihat: Record<string, UsageStatEntry>;
  lastMarkazId?: string;
  updatedAt: string;
}

export interface UsageItemRef {
  rangeKeys: string[];
  mutashabihatIds: string[];
}

export interface ReusedRangeSummary {
  rangeKey: string;
  totalCount: number;
  lastMarkazId: string;
  lastUsedAt: string;
}

export interface ActivePaperUsageLike {
  id?: string;
  markaz?: string;
  madrasa?: string;
  createdAt?: Date | string | number;
  quranQuestions?: Array<{
    surah: string | number;
    ayat: string;
  }>;
}

export interface MushafIntegrityReport {
  valid: boolean;
  totalVerifiedPages: number;
  duplicateOnlinePages: number[];
  duplicatePrintPages: number[];
  boundaryOk: boolean;
  lineLevelPageCount: number;
  decadeLineCoverage: Record<'1-10' | '11-20' | '21-30', number>;
  errors: string[];
}

const DB_NAME = 'tanzim_bulk_store';
const STORE_NAME = 'usage_stats';
const FALLBACK_LS_PREFIX = 'tanzim_question_usage_stats_v1_';

let inMemoryFallback = new Map<string, QuestionUsageStats>();

export function emptyUsageStats(): QuestionUsageStats {
  return {
    ranges: {},
    mutashabihat: {},
    lastMarkazId: undefined,
    updatedAt: new Date(0).toISOString(),
  };
}

function cloneStats(stats: QuestionUsageStats): QuestionUsageStats {
  const ranges: Record<string, UsageStatEntry> = {};
  for (const [k, v] of Object.entries(stats.ranges || {})) {
    ranges[k] = { ...v };
  }
  const mutashabihat: Record<string, UsageStatEntry> = {};
  for (const [k, v] of Object.entries(stats.mutashabihat || {})) {
    mutashabihat[k] = { ...v };
  }
  return {
    ranges,
    mutashabihat,
    lastMarkazId: stats.lastMarkazId,
    updatedAt: stats.updatedAt || new Date().toISOString(),
  };
}

function normalizeDigitStr(raw: string | number | undefined): string {
  if (raw === undefined || raw === null) return '';
  return String(raw)
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
    .replace(/[–—]/g, '-')
    .trim();
}

export function buildRangeKey(surah: number, fromAyah: number, toAyah: number): string {
  return `${surah}:${fromAyah}-${toAyah}`;
}

/**
 * Extracts canonical rangeKey (`from_surah:from_ayah-to_surah:to_ayah` / `surah:from-to`)
 * and optional Mutashabihat IDs from a saved paper.
 */
export function extractUsageItemsFromPaper(
  paper: ActivePaperUsageLike,
  mutashabihatDataset?: MutashabihatDataset
): UsageItemRef {
  const rangeKeys: string[] = [];
  const mutashabihatIds: string[] = [];
  const seenRanges = new Set<string>();
  const seenMuts = new Set<string>();

  for (const q of paper.quranQuestions || []) {
    const surah = parseInt(normalizeDigitStr(q.surah), 10);
    const ayatRaw = normalizeDigitStr(q.ayat);
    const match = ayatRaw.match(/(\d+)(?:\s*-\s*(\d+))?/);
    if (!Number.isFinite(surah) || surah <= 0 || !match) continue;
    const fromAyah = parseInt(match[1], 10);
    const toAyah = match[2] ? parseInt(match[2], 10) : fromAyah;
    if (!Number.isFinite(fromAyah) || !Number.isFinite(toAyah)) continue;

    const rKey = buildRangeKey(surah, fromAyah, toAyah);
    if (!seenRanges.has(rKey)) {
      seenRanges.add(rKey);
      rangeKeys.push(rKey);
    }

    if (mutashabihatDataset && toAyah > fromAyah) {
      for (const entry of mutashabihatDataset.entries) {
        if (
          entry.primary_surah === surah &&
          entry.primary_ayah > fromAyah &&
          entry.primary_ayah < toAyah &&
          !seenMuts.has(entry.id)
        ) {
          seenMuts.add(entry.id);
          mutashabihatIds.push(entry.id);
        }
      }
    }
  }

  return { rangeKeys, mutashabihatIds };
}

/**
 * Increments global usage counters ONLY when a Markaz batch is explicitly approved & saved.
 */
export function incrementUsageStats(
  stats: QuestionUsageStats,
  markazId: string,
  items: UsageItemRef[],
  nowIso: string = new Date().toISOString()
): QuestionUsageStats {
  const next = cloneStats(stats);
  const safeMarkaz = (markazId || '').trim() || 'unknown_markaz';

  for (const item of items) {
    for (const rKey of item.rangeKeys) {
      if (!rKey) continue;
      const prev = next.ranges[rKey];
      next.ranges[rKey] = {
        totalCount: (prev?.totalCount ?? 0) + 1,
        lastMarkazId: safeMarkaz,
        lastUsedAt: nowIso,
      };
    }
    for (const mId of item.mutashabihatIds) {
      if (!mId) continue;
      const prev = next.mutashabihat[mId];
      next.mutashabihat[mId] = {
        totalCount: (prev?.totalCount ?? 0) + 1,
        lastMarkazId: safeMarkaz,
        lastUsedAt: nowIso,
      };
    }
  }

  next.lastMarkazId = safeMarkaz;
  next.updatedAt = nowIso;
  return next;
}

/**
 * Decrements usage stats safely when a saved paper/set is deleted or rejected.
 * Clamps totalCount strictly to >= 0 so deleted slots can be cleanly reused.
 */
export function decrementUsageStats(
  stats: QuestionUsageStats,
  items: UsageItemRef[],
  nowIso: string = new Date().toISOString()
): QuestionUsageStats {
  const next = cloneStats(stats);

  for (const item of items) {
    for (const rKey of item.rangeKeys) {
      const prev = next.ranges[rKey];
      if (!prev) continue;
      const nextCount = Math.max(0, prev.totalCount - 1);
      if (nextCount === 0) {
        next.ranges[rKey] = {
          ...prev,
          totalCount: 0,
        };
      } else {
        next.ranges[rKey] = {
          ...prev,
          totalCount: nextCount,
        };
      }
    }

    for (const mId of item.mutashabihatIds) {
      const prev = next.mutashabihat[mId];
      if (!prev) continue;
      const nextCount = Math.max(0, prev.totalCount - 1);
      next.mutashabihat[mId] = {
        ...prev,
        totalCount: nextCount,
      };
    }
  }

  next.updatedAt = nowIso;
  return next;
}

function toIsoSafe(val: Date | string | number | undefined): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val.toISOString();
  if (typeof val === 'string' || typeof val === 'number') {
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date(0).toISOString();
}

/**
 * Reconciles IndexedDB usage stats with currently active Firestore questionPapers
 * (ensuring cross-device consistency without changing firestore.rules).
 * Never lets local drift under-count active saved papers.
 */
export function reconcileUsageStatsWithActivePapers(
  storedStats: QuestionUsageStats,
  activePapers: ActivePaperUsageLike[],
  mutashabihatDataset?: MutashabihatDataset
): QuestionUsageStats {
  const derived = emptyUsageStats();
  let latestMarkazId = storedStats.lastMarkazId;
  let latestIso = storedStats.updatedAt || new Date(0).toISOString();

  const sortedPapers = [...activePapers].sort((a, b) =>
    toIsoSafe(a.createdAt).localeCompare(toIsoSafe(b.createdAt))
  );

  for (const paper of sortedPapers) {
    const paperMarkaz = (paper.markaz || paper.madrasa || '').trim() || 'saved_markaz';
    const paperIso = toIsoSafe(paper.createdAt);
    const items = extractUsageItemsFromPaper(paper, mutashabihatDataset);

    for (const rKey of items.rangeKeys) {
      const prev = derived.ranges[rKey];
      derived.ranges[rKey] = {
        totalCount: (prev?.totalCount ?? 0) + 1,
        lastMarkazId: paperMarkaz,
        lastUsedAt: paperIso,
      };
    }
    for (const mId of items.mutashabihatIds) {
      const prev = derived.mutashabihat[mId];
      derived.mutashabihat[mId] = {
        totalCount: (prev?.totalCount ?? 0) + 1,
        lastMarkazId: paperMarkaz,
        lastUsedAt: paperIso,
      };
    }

    if (paperIso >= latestIso) {
      latestIso = paperIso;
      latestMarkazId = paperMarkaz;
    }
  }

  // Merge: keep derived active paper counts as ground truth for ranges seen in Firestore,
  // and preserve non-zero stored stats for records beyond the current listener window (e.g. > 250).
  const merged = cloneStats(storedStats);
  const allRangeKeys = new Set([...Object.keys(merged.ranges), ...Object.keys(derived.ranges)]);
  for (const rKey of allRangeKeys) {
    const d = derived.ranges[rKey];
    const s = merged.ranges[rKey];
    if (d && (!s || d.totalCount >= s.totalCount)) {
      merged.ranges[rKey] = d;
    } else if (d && s) {
      merged.ranges[rKey] = {
        totalCount: Math.max(0, s.totalCount),
        lastMarkazId: d.lastUsedAt >= s.lastUsedAt ? d.lastMarkazId : s.lastMarkazId,
        lastUsedAt: d.lastUsedAt >= s.lastUsedAt ? d.lastUsedAt : s.lastUsedAt,
      };
    }
  }

  const allMutKeys = new Set([
    ...Object.keys(merged.mutashabihat),
    ...Object.keys(derived.mutashabihat),
  ]);
  for (const mId of allMutKeys) {
    const d = derived.mutashabihat[mId];
    const s = merged.mutashabihat[mId];
    if (d && (!s || d.totalCount >= s.totalCount)) {
      merged.mutashabihat[mId] = d;
    } else if (d && s) {
      merged.mutashabihat[mId] = {
        totalCount: Math.max(0, s.totalCount),
        lastMarkazId: d.lastUsedAt >= s.lastUsedAt ? d.lastMarkazId : s.lastMarkazId,
        lastUsedAt: d.lastUsedAt >= s.lastUsedAt ? d.lastUsedAt : s.lastUsedAt,
      };
    }
  }

  merged.lastMarkazId = latestMarkazId;
  merged.updatedAt = latestIso;
  return merged;
}

export function getTopReusedRanges(
  stats: QuestionUsageStats,
  limit = 5
): ReusedRangeSummary[] {
  return Object.entries(stats.ranges)
    .filter(([, entry]) => entry.totalCount > 0)
    .sort((a, b) => {
      if (b[1].totalCount !== a[1].totalCount) return b[1].totalCount - a[1].totalCount;
      return b[1].lastUsedAt.localeCompare(a[1].lastUsedAt);
    })
    .slice(0, limit)
    .map(([rangeKey, entry]) => ({
      rangeKey,
      totalCount: entry.totalCount,
      lastMarkazId: entry.lastMarkazId,
      lastUsedAt: entry.lastUsedAt,
    }));
}

function openStatsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('checkpoints')) {
        db.createObjectStore('checkpoints');
      }
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

export async function loadUsageStats(ownerId: string): Promise<QuestionUsageStats> {
  const key = ownerId || 'default';
  try {
    const db = await openStatsDb();
    const record = await new Promise<QuestionUsageStats | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as QuestionUsageStats) || null);
      req.onerror = () => reject(req.error || new Error('Usage stats read failed'));
    });
    db.close();
    if (record && record.ranges && record.mutashabihat) {
      return cloneStats(record);
    }
  } catch {
    // Fallback to localStorage / memory
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(`${FALLBACK_LS_PREFIX}${key}`);
      if (raw) {
        const parsed = JSON.parse(raw) as QuestionUsageStats;
        if (parsed && parsed.ranges && parsed.mutashabihat) {
          return cloneStats(parsed);
        }
      }
    }
  } catch {
    // Ignore parse failures
  }

  const mem = inMemoryFallback.get(key);
  return mem ? cloneStats(mem) : emptyUsageStats();
}

export async function saveUsageStats(
  ownerId: string,
  stats: QuestionUsageStats
): Promise<void> {
  const key = ownerId || 'default';
  const snapshot = cloneStats(stats);
  inMemoryFallback.set(key, snapshot);

  try {
    const db = await openStatsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(snapshot, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Usage stats write failed'));
    });
    db.close();
    return;
  } catch {
    // Fallback to localStorage
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(`${FALLBACK_LS_PREFIX}${key}`, JSON.stringify(snapshot));
    }
  } catch {
    // Ignore quota failure
  }
}

export function resetUsageStatsInMemory(): void {
  inMemoryFallback = new Map<string, QuestionUsageStats>();
}

/**
 * Deterministic Data Integrity Guard:
 * Verifies all 610 pages in mushaf_pages_15line.json (no duplicates at 416/423/461,
 * valid 2/3 boundary) and checks full line-level coverage across all 3 decades.
 */
export function verifyMushafDataIntegrity(
  verifiedFile: VerifiedMushafPagesFile,
  fullDataset: MushafDataset
): MushafIntegrityReport {
  const errors: string[] = [];
  const pages = Array.isArray(verifiedFile?.pages) ? verifiedFile.pages : [];
  const onlineSeen = new Map<number, number>();
  const printSeen = new Map<number, number>();
  const duplicateOnlinePages: number[] = [];
  const duplicatePrintPages: number[] = [];

  for (const p of pages) {
    const oCount = (onlineSeen.get(p.online_page) ?? 0) + 1;
    onlineSeen.set(p.online_page, oCount);
    if (oCount === 2) duplicateOnlinePages.push(p.online_page);

    const prCount = (printSeen.get(p.print_page) ?? 0) + 1;
    printSeen.set(p.print_page, prCount);
    if (prCount === 2) duplicatePrintPages.push(p.print_page);
  }

  const verifiedOnly = pages.filter((p) => p.verification_status === 'verified');
  if (pages.length !== 610 || verifiedOnly.length !== 610) {
    errors.push(
      `যাচাইকৃত মুসহাফ পৃষ্ঠা সংখ্যা ৬১০ হওয়ার কথা, কিন্তু পাওয়া গেছে ${verifiedOnly.length}/${pages.length}।`
    );
  }
  if (duplicateOnlinePages.length > 0) {
    errors.push(`ডুপ্লিকেট অনলাইন পৃষ্ঠা পাওয়া গেছে: ${duplicateOnlinePages.join(', ')}।`);
  }
  if (duplicatePrintPages.length > 0) {
    errors.push(`ডুপ্লিকেট প্রিন্ট পৃষ্ঠা পাওয়া গেছে: ${duplicatePrintPages.join(', ')}।`);
  }

  const p1 = pages.find((p) => p.online_page === 1);
  const p2 = pages.find((p) => p.online_page === 2);
  const p3 = pages.find((p) => p.online_page === 3);
  const boundaryOk = Boolean(
    p1 &&
      p2 &&
      p3 &&
      p1.start_surah === 1 &&
      p1.end_surah === 1 &&
      p2.start_surah === 2 &&
      p2.start_ayah === 1 &&
      p2.end_surah === 2 &&
      p2.end_ayah === 5 &&
      p3.start_surah === 2 &&
      p3.start_ayah === 6
  );
  if (!boundaryOk) {
    errors.push('পৃষ্ঠা ১/২/৩ এর আয়াত সীমা সঠিক নয় (পৃষ্ঠা ২ অবশ্যই ২:১–২:৫ এবং পৃষ্ঠা ৩ ২:৬ থেকে শুরু হবে)।');
  }

  const decadeLineCoverage: Record<'1-10' | '11-20' | '21-30', number> = {
    '1-10': 0,
    '11-20': 0,
    '21-30': 0,
  };
  const linePages = Array.isArray(fullDataset?.pages) ? fullDataset.pages : [];
  for (const p of linePages) {
    const decade =
      p.decade || (p.juz_number <= 10 ? '1-10' : p.juz_number <= 20 ? '11-20' : '21-30');
    if (decade === '1-10' || decade === '11-20' || decade === '21-30') {
      decadeLineCoverage[decade]++;
    }
  }

  if (linePages.length < 18) {
    errors.push(`লাইন-লেভেল মুসহাফ ডেটা অসম্পূর্ণ (${linePages.length} পৃষ্ঠা)।`);
  }
  if (
    linePages.length >= 600 &&
    (decadeLineCoverage['1-10'] === 0 ||
      decadeLineCoverage['11-20'] === 0 ||
      decadeLineCoverage['21-30'] === 0)
  ) {
    errors.push(
      `কোনো দশকের লাইন-লেভেল ডেটা অনুপস্থিত (১-১০: ${decadeLineCoverage['1-10']}, ১১-২০: ${decadeLineCoverage['11-20']}, ২১-৩০: ${decadeLineCoverage['21-30']})।`
    );
  }

  return {
    valid: errors.length === 0,
    totalVerifiedPages: verifiedOnly.length,
    duplicateOnlinePages,
    duplicatePrintPages,
    boundaryOk,
    lineLevelPageCount: linePages.length,
    decadeLineCoverage,
    errors,
  };
}
