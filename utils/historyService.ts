import type { QuestionHistoryRecord } from './mushafTypes';

const HISTORY_STORAGE_KEY = 'tanzim_question_history_v1';

export interface HistoryIndex {
  records: QuestionHistoryRecord[];
  /** Key: "surah:from-to" -> usage count */
  rangeCounts: Map<string, number>;
  /** Key: page_number -> usage count */
  pageCounts: Map<number, number>;
  /** Key: mutashabihat_id -> usage count */
  mutashabihatCounts: Map<string, number>;
  /** Key: "centerCode:surah:from-to" -> true if center already received this exact range */
  centerRangeSet: Set<string>;
  /** Canonical sorted question pairs ("qA|qB") that already co-occurred in an assembled paper (zero pair-overlap) */
  pairSignatures: Set<string>;
}

export function rangeSignature(surah: number, fromAyah: number, toAyah: number): string {
  return `${surah}:${fromAyah}-${toAyah}`;
}

export function canonicalPairKey(sigA: string, sigB: string): string {
  return sigA < sigB ? `${sigA}|${sigB}` : `${sigB}|${sigA}`;
}

export function buildHistoryIndex(records: QuestionHistoryRecord[]): HistoryIndex {
  const rangeCounts = new Map<string, number>();
  const pageCounts = new Map<number, number>();
  const mutashabihatCounts = new Map<string, number>();
  const centerRangeSet = new Set<string>();
  const pairSignatures = new Set<string>();

  const byPaperKey = new Map<string, string[]>();

  for (const rec of records) {
    const rSig = rangeSignature(rec.surah_number, rec.from_ayah, rec.to_ayah);
    rangeCounts.set(rSig, (rangeCounts.get(rSig) || 0) + 1);
    pageCounts.set(rec.start_page, (pageCounts.get(rec.start_page) || 0) + 1);

    for (const mutId of rec.mutashabihat_ids || []) {
      mutashabihatCounts.set(mutId, (mutashabihatCounts.get(mutId) || 0) + 1);
    }

    if (rec.exam_center_code) {
      centerRangeSet.add(`${rec.exam_center_code}:${rSig}`);
    }

    const pKey = `${rec.batch_id || ''}:${rec.exam_date}:${rec.exam_center_code}`;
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
    records,
    rangeCounts,
    pageCounts,
    mutashabihatCounts,
    centerRangeSet,
    pairSignatures,
  };
}

export function appendToHistoryIndex(
  index: HistoryIndex,
  newRecords: QuestionHistoryRecord[]
): void {
  const paperSigs: string[] = [];
  for (const rec of newRecords) {
    index.records.push(rec);
    const rSig = rangeSignature(rec.surah_number, rec.from_ayah, rec.to_ayah);
    paperSigs.push(rSig);
    index.rangeCounts.set(rSig, (index.rangeCounts.get(rSig) || 0) + 1);
    index.pageCounts.set(rec.start_page, (index.pageCounts.get(rec.start_page) || 0) + 1);

    for (const mutId of rec.mutashabihat_ids || []) {
      index.mutashabihatCounts.set(mutId, (index.mutashabihatCounts.get(mutId) || 0) + 1);
    }

    if (rec.exam_center_code) {
      index.centerRangeSet.add(`${rec.exam_center_code}:${rSig}`);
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
    return Array.isArray(parsed) ? (parsed as QuestionHistoryRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveQuestionHistory(records: QuestionHistoryRecord[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    // Keep the most recent 12,000 records (~4,000 3-question papers) to stay well within localStorage limits
    const capped = records.length > 12000 ? records.slice(records.length - 12000) : records;
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    // Ignore storage quota issues
  }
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
