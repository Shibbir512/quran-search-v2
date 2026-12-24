import type { QuestionHistoryRecord } from './mushafTypes';

const HISTORY_STORAGE_KEY = 'tanzim_question_history_v1';

export interface HistoryIndex {
  records: QuestionHistoryRecord[];
  /** Key: "surah:from-to" -> active usage count */
  rangeCounts: Map<string, number>;
  /** Key: page_number -> active usage count */
  pageCounts: Map<number, number>;
  /** Key: "pageNo:startLine" -> active usage count (Policy v2.2 slot reclamation) */
  slotCounts: Map<string, number>;
  /** Set of currently active occupied slots ("pageNo:startLine") */
  usedSlots: Set<string>;
  /** Key: mutashabihat_id -> active usage count */
  mutashabihatCounts: Map<string, number>;
  /** Key: "centerCode:surah:from-to" -> true if active paper for center received this range */
  centerRangeSet: Set<string>;
  /** Key: batch_id -> set of active "surah:from-to" signatures inside that batch */
  batchUsedQuestions: Map<string, Set<string>>;
  /** Canonical sorted question pairs ("qA|qB") co-occurring in currently active papers */
  pairSignatures: Set<string>;
  /** Alias of pairSignatures for Policy v2.2 clarity */
  pairOverlapSet: Set<string>;
}

export interface ActivePaperLike {
  id: string;
  markaz?: string;
  madrasa?: string;
  madrasaName?: string;
  marhala?: string;
  paraGroup?: string;
  batchId?: string;
  deleted?: boolean;
  quranQuestions?: Array<{
    surah: string | number;
    ayat: string;
    page?: string | number;
    onlinePage?: number;
    startLine?: number;
    batchId?: string;
    mutashabihatIds?: string[];
  }>;
}

export function rangeSignature(surah: number, fromAyah: number, toAyah: number): string {
  return `${surah}:${fromAyah}-${toAyah}`;
}

export function slotKey(pageNo: number, startLine: number): string {
  return `${pageNo}:${startLine}`;
}

export function canonicalPairKey(sigA: string, sigB: string): string {
  return sigA < sigB ? `${sigA}|${sigB}` : `${sigB}|${sigA}`;
}

function parseAsciiNumber(raw: string | number | undefined, fallback = 0): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback;
  if (!raw) return fallback;
  const ascii = String(raw).replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).trim();
  const n = parseInt(ascii, 10);
  return Number.isFinite(n) ? n : fallback;
}

function parseAyahBounds(raw: string): [number, number] | null {
  const ascii = String(raw || '')
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
    .replace(/[–—]/g, '-')
    .trim();
  const match = ascii.match(/(\d+)(?:\s*-\s*(\d+))?/);
  if (!match) return null;
  const from = parseInt(match[1], 10);
  const to = match[2] ? parseInt(match[2], 10) : from;
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return [from, to];
}

/**
 * Adapts currently active (non-deleted) saved papers into QuestionHistoryRecord[]
 * so usage tracking can be recomputed dynamically with zero stale blocklists.
 */
export function historyRecordsFromActivePapers(
  activePapers: ActivePaperLike[]
): QuestionHistoryRecord[] {
  const out: QuestionHistoryRecord[] = [];
  for (const paper of activePapers) {
    if (paper.deleted) continue;
    const questions = paper.quranQuestions || [];
    questions.forEach((q, idx) => {
      const surah = parseAsciiNumber(q.surah, 0);
      const bounds = parseAyahBounds(q.ayat);
      if (surah <= 0 || !bounds) return;
      const [fromAyah, toAyah] = bounds;
      const pageNo =
        typeof q.onlinePage === 'number' && q.onlinePage > 0
          ? q.onlinePage
          : parseAsciiNumber(q.page, 0);
      const startLine =
        typeof q.startLine === 'number' && q.startLine >= 1 ? q.startLine : idx === 0 ? 1 : 0;
      const resolvedBatchId = q.batchId || paper.batchId;

      out.push({
        id: `${paper.id}_q${idx + 1}`,
        paper_id: paper.id,
        exam_date: '',
        decade_mode: 'all_three',
        resolved_decade: '1-10',
        marhala: paper.marhala || '',
        para_group: paper.paraGroup || '',
        exam_center_code: paper.madrasa || '',
        exam_center_name: paper.madrasaName || paper.madrasa || '',
        markaz: paper.markaz || '',
        role: idx === 0 ? 'Q1_EASY' : idx === 1 ? 'Q2_MUTASHABIHAT' : 'Q3_BALANCED',
        surah_number: surah,
        from_ayah: fromAyah,
        to_ayah: toAyah,
        start_page: pageNo,
        end_page: pageNo,
        start_line: startLine,
        end_line: startLine,
        line_count: 10,
        start_region: startLine <= 5 ? 'start' : startLine <= 10 ? 'middle' : 'end',
        mutashabihat_ids: Array.isArray(q.mutashabihatIds) ? [...q.mutashabihatIds] : [],
        difficulty: idx === 0 ? 'easy' : idx === 1 ? 'medium' : 'hard',
        ...(resolvedBatchId ? { batch_id: resolvedBatchId } : {}),
      });
    });
  }
  return out;
}

/**
 * Policy v2.2 Dynamic Active Usage Index:
 * Computes usageCount, usedSlots, batchUsedQuestions, and pairOverlapSet strictly
 * from currently active (non-deleted) records. Deleting any paper or question and
 * rebuilding immediately frees its Mushaf slot, batch lock, and pair overlaps.
 */
export function buildActiveUsageIndex(records: QuestionHistoryRecord[]): HistoryIndex {
  const activeRecords = records.filter((r) => !r.deleted);
  const rangeCounts = new Map<string, number>();
  const pageCounts = new Map<number, number>();
  const slotCounts = new Map<string, number>();
  const usedSlots = new Set<string>();
  const mutashabihatCounts = new Map<string, number>();
  const centerRangeSet = new Set<string>();
  const batchUsedQuestions = new Map<string, Set<string>>();
  const pairSignatures = new Set<string>();

  const byPaperKey = new Map<string, string[]>();

  for (const rec of activeRecords) {
    const rSig = rangeSignature(rec.surah_number, rec.from_ayah, rec.to_ayah);
    rangeCounts.set(rSig, (rangeCounts.get(rSig) || 0) + 1);
    pageCounts.set(rec.start_page, (pageCounts.get(rec.start_page) || 0) + 1);

    if (rec.start_page > 0 && rec.start_line >= 1) {
      const sKey = slotKey(rec.start_page, rec.start_line);
      slotCounts.set(sKey, (slotCounts.get(sKey) || 0) + 1);
      usedSlots.add(sKey);
    }

    for (const mutId of rec.mutashabihat_ids || []) {
      mutashabihatCounts.set(mutId, (mutashabihatCounts.get(mutId) || 0) + 1);
    }

    if (rec.exam_center_code) {
      centerRangeSet.add(`${rec.exam_center_code}:${rSig}`);
    }

    if (rec.batch_id) {
      let bSet = batchUsedQuestions.get(rec.batch_id);
      if (!bSet) {
        bSet = new Set<string>();
        batchUsedQuestions.set(rec.batch_id, bSet);
      }
      bSet.add(rSig);
    }

    const pKey = rec.paper_id
      ? `paper:${rec.paper_id}`
      : `${rec.batch_id || ''}:${rec.exam_date}:${rec.exam_center_code}`;
    const list = byPaperKey.get(pKey) || [];
    list.push(rSig);
    byPaperKey.set(pKey, list);
  }

  byPaperKey.forEach((sigs) => {
    for (let i = 0; i < sigs.length; i++) {
      for (let j = i + 1; j < sigs.length; j++) {
        pairSignatures.add(canonicalPairKey(sigs[i], sigs[j]));
      }
    }
  });

  return {
    records: [...activeRecords],
    rangeCounts,
    pageCounts,
    slotCounts,
    usedSlots,
    mutashabihatCounts,
    centerRangeSet,
    batchUsedQuestions,
    pairSignatures,
    pairOverlapSet: pairSignatures,
  };
}

/**
 * Backward-compatible alias that delegates strictly to buildActiveUsageIndex.
 */
export function buildHistoryIndex(records: QuestionHistoryRecord[]): HistoryIndex {
  return buildActiveUsageIndex(records);
}

export function appendToHistoryIndex(
  index: HistoryIndex,
  newRecords: QuestionHistoryRecord[]
): void {
  const paperSigs: string[] = [];
  for (const rec of newRecords) {
    if (rec.deleted) continue;
    index.records.push(rec);
    const rSig = rangeSignature(rec.surah_number, rec.from_ayah, rec.to_ayah);
    paperSigs.push(rSig);
    index.rangeCounts.set(rSig, (index.rangeCounts.get(rSig) || 0) + 1);
    index.pageCounts.set(rec.start_page, (index.pageCounts.get(rec.start_page) || 0) + 1);

    if (rec.start_page > 0 && rec.start_line >= 1) {
      const sKey = slotKey(rec.start_page, rec.start_line);
      index.slotCounts.set(sKey, (index.slotCounts.get(sKey) || 0) + 1);
      index.usedSlots.add(sKey);
    }

    for (const mutId of rec.mutashabihat_ids || []) {
      index.mutashabihatCounts.set(mutId, (index.mutashabihatCounts.get(mutId) || 0) + 1);
    }

    if (rec.exam_center_code) {
      index.centerRangeSet.add(`${rec.exam_center_code}:${rSig}`);
    }

    if (rec.batch_id) {
      let bSet = index.batchUsedQuestions.get(rec.batch_id);
      if (!bSet) {
        bSet = new Set<string>();
        index.batchUsedQuestions.set(rec.batch_id, bSet);
      }
      bSet.add(rSig);
    }
  }

  for (let i = 0; i < paperSigs.length; i++) {
    for (let j = i + 1; j < paperSigs.length; j++) {
      index.pairSignatures.add(canonicalPairKey(paperSigs[i], paperSigs[j]));
    }
  }
}

export function loadQuestionHistory(): QuestionHistoryRecord[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as QuestionHistoryRecord[]).filter((r) => !r.deleted);
  } catch {
    return [];
  }
}

export function saveQuestionHistory(records: QuestionHistoryRecord[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const active = records.filter((r) => !r.deleted);
    const capped = active.length > 12000 ? active.slice(active.length - 12000) : active;
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    // Ignore storage quota issues
  }
}

/**
 * Policy v2.2 Delete & Automatic Slot Reclamation:
 * Removes all local cached history records belonging to a deleted paperId so its
 * Mushaf slot, batch lock, and pair-overlap entries are released immediately.
 */
export function removePaperFromHistory(paperId: string): QuestionHistoryRecord[] {
  const existing = loadQuestionHistory();
  const remaining = existing.filter((r) => r.paper_id !== paperId && !r.id.startsWith(`${paperId}_`));
  if (remaining.length !== existing.length) {
    saveQuestionHistory(remaining);
  }
  return remaining;
}

/**
 * Syncs local cached history to contain ONLY records belonging to currently active paper IDs.
 */
export function syncHistoryWithActivePaperIds(activePaperIds: Set<string>): QuestionHistoryRecord[] {
  const existing = loadQuestionHistory();
  const remaining = existing.filter(
    (r) => !r.paper_id || activePaperIds.has(r.paper_id)
  );
  if (remaining.length !== existing.length) {
    saveQuestionHistory(remaining);
  }
  return remaining;
}

export function clearQuestionHistory(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(HISTORY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}
