/**
 * Pure, deterministic, ultra-fast (< 5ms for N <= 100) anti-cluster paper ordering
 * for oral Qur'an exams.
 *
 * - Never mutates paper contents, Firestore data, or audit verdicts.
 * - Keeps consecutive printed papers separated by Mushaf page, Para, Surah,
 *   Surah-start rhythm, and difficulty pair — strictly within each
 *   `(markaz + paraGroup/division)` bundle so different centers never mix.
 */
import { getHafeziParaPage, getHafeziParaPageFromOnline } from './mushafDataStore';
import { parseQuestionRef } from './mushafLayout';

export interface AntiClusterSlotMeta {
  printPage: number;
  onlinePage: number;
  para: number;
  surah: number;
  fromAyah: number;
}

export interface AntiClusterPaperMeta {
  slots: AntiClusterSlotMeta[];
  difficultyPair?: string;
  hasSurahStart: boolean;
}

export interface OrderSpreadMetrics {
  consecutiveAdjacentPairs: number;
  sequential3Runs: number;
  minConsecutiveSlotGap: number;
  medianConsecutiveSlotGap: number;
}

/** Deterministic FNV-1a string hash returning unsigned 32-bit seed. */
export function createAntiClusterSeed(label: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < label.length; i++) {
    h ^= label.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

/** Deterministic Mulberry32 PRNG. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pairPenalty(
  prev: AntiClusterPaperMeta,
  curr: AntiClusterPaperMeta,
  distance: 1 | 2 | 3
): number {
  let cost = 0;
  const sLen = Math.min(prev.slots.length, curr.slots.length);

  for (let s = 0; s < sLen; s++) {
    const a = prev.slots[s];
    const b = curr.slots[s];
    const diff = Math.abs(b.printPage - a.printPage);

    if (distance === 1) {
      if (diff <= 1) cost += 10000;
      else if (diff === 2) cost += 5000;
      else if (diff <= 4) cost += 1200;
      else if (diff <= 6) cost += 550;

      if (a.para > 0 && a.para === b.para) cost += 420;
      if (a.surah > 0 && a.surah === b.surah) cost += 300;
    } else if (distance === 2) {
      if (diff <= 2) cost += 900;
      else if (diff <= 6) cost += 200;
      if (a.para > 0 && a.para === b.para) cost += 120;
      if (a.surah > 0 && a.surah === b.surah) cost += 75;
    } else {
      if (diff <= 3) cost += 120;
    }
  }

  if (distance === 1) {
    if (prev.hasSurahStart && curr.hasSurahStart) cost += 150;
    if (
      prev.difficultyPair &&
      prev.difficultyPair === curr.difficultyPair &&
      prev.difficultyPair !== 'medium+medium'
    ) {
      cost += 90;
    }
    // Light cross-slot adjacent-page avoidance
    for (let i = 0; i < prev.slots.length; i++) {
      const p1 = prev.slots[i].printPage;
      for (let j = 0; j < curr.slots.length; j++) {
        if (i === j) continue;
        if (Math.abs(curr.slots[j].printPage - p1) <= 2) {
          cost += 25;
        }
      }
    }
  }

  return cost;
}

function sequential3Penalty(
  a: AntiClusterPaperMeta,
  b: AntiClusterPaperMeta,
  c: AntiClusterPaperMeta
): number {
  let cost = 0;
  const sLen = Math.min(a.slots.length, b.slots.length, c.slots.length);
  for (let s = 0; s < sLen; s++) {
    const d1 = b.slots[s].printPage - a.slots[s].printPage;
    const d2 = c.slots[s].printPage - b.slots[s].printPage;
    if ((d1 > 0 && d2 > 0 && d1 <= 2 && d2 <= 2) || (d1 < 0 && d2 < 0 && d1 >= -2 && d2 >= -2)) {
      cost += 12000;
    }
  }
  return cost;
}

function totalOrderCost(metas: readonly AntiClusterPaperMeta[], order: readonly number[]): number {
  let cost = 0;
  const n = order.length;
  for (let i = 1; i < n; i++) {
    const curr = metas[order[i]];
    cost += pairPenalty(metas[order[i - 1]], curr, 1);
    if (i >= 2) {
      const prev2 = metas[order[i - 2]];
      cost += pairPenalty(prev2, curr, 2);
      cost += sequential3Penalty(prev2, metas[order[i - 1]], curr);
    }
    if (i >= 3) {
      cost += pairPenalty(metas[order[i - 3]], curr, 3);
    }
  }
  return cost;
}

function localOrderCostAt(
  metas: readonly AntiClusterPaperMeta[],
  order: readonly number[],
  idx: number
): number {
  let cost = 0;
  const n = order.length;
  const start = Math.max(1, idx);
  const end = Math.min(n - 1, idx + 3);
  for (let i = start; i <= end; i++) {
    const curr = metas[order[i]];
    cost += pairPenalty(metas[order[i - 1]], curr, 1);
    if (i >= 2) {
      const prev2 = metas[order[i - 2]];
      cost += pairPenalty(prev2, curr, 2);
      cost += sequential3Penalty(prev2, metas[order[i - 1]], curr);
    }
    if (i >= 3) {
      cost += pairPenalty(metas[order[i - 3]], curr, 3);
    }
  }
  return cost;
}

/**
 * Reorders `items` to eliminate adjacent/clustered pages, Paras, Surahs, and
 * consecutive Surah-starts using greedy sliding-window placement + bounded 2-opt swaps.
 * Guaranteed pure and fast (< 5ms for N <= 100).
 */
export function orderPapersAntiCluster<T>(
  items: readonly T[],
  extractMeta: (item: T) => AntiClusterPaperMeta,
  seed = 20261226
): T[] {
  const n = items.length;
  if (n <= 2) return [...items];

  const rng = makeRng(seed);
  const metas = items.map(extractMeta);

  // Seeded initial candidate permutation so ties never follow ascending Mushaf page order
  const remaining: number[] = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = remaining[i];
    remaining[i] = remaining[j];
    remaining[j] = tmp;
  }

  // Greedy sliding-window construction over i-1, i-2, i-3
  const order: number[] = [remaining.pop()!];
  while (remaining.length > 0) {
    const pos = order.length;
    const prev1 = metas[order[pos - 1]];
    const prev2 = pos >= 2 ? metas[order[pos - 2]] : null;
    const prev3 = pos >= 3 ? metas[order[pos - 3]] : null;

    let bestRemIdx = 0;
    let bestScore = Infinity;

    for (let r = 0; r < remaining.length; r++) {
      const cand = metas[remaining[r]];
      let score = pairPenalty(prev1, cand, 1);
      if (prev2) {
        score += pairPenalty(prev2, cand, 2);
        score += sequential3Penalty(prev2, prev1, cand);
      }
      if (prev3) {
        score += pairPenalty(prev3, cand, 3);
      }
      // Small deterministic tie jitter
      score += rng() * 0.5;
      if (score < bestScore) {
        bestScore = score;
        bestRemIdx = r;
      }
    }

    order.push(remaining[bestRemIdx]);
    remaining.splice(bestRemIdx, 1);
  }

  // Bounded 2-opt swap pass focusing on remaining high-cost indices (O(100 * K) -> < 2ms)
  const maxPasses = n <= 40 ? 4 : 3;
  for (let pass = 0; pass < maxPasses; pass++) {
    let improved = false;
    const baseCost = totalOrderCost(metas, order);
    if (baseCost === 0) break;

    for (let i = 0; i < n; i++) {
      // Skip positions that already have zero local violation
      const iCurLocal = localOrderCostAt(metas, order, i);
      if (iCurLocal === 0) continue;

      let bestJ = -1;
      let bestDelta = 0;
      for (let j = 0; j < n; j++) {
        if (i === j || Math.abs(i - j) <= 1) continue;
        const before = iCurLocal + localOrderCostAt(metas, order, j);
        const tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
        const after = localOrderCostAt(metas, order, i) + localOrderCostAt(metas, order, j);
        order[j] = order[i];
        order[i] = tmp;
        const delta = after - before;
        if (delta < bestDelta) {
          bestDelta = delta;
          bestJ = j;
        }
      }

      if (bestJ >= 0 && bestDelta < -1) {
        const tmp = order[i];
        order[i] = order[bestJ];
        order[bestJ] = tmp;
        improved = true;
      }
    }

    if (!improved) break;
  }

  return order.map((idx) => items[idx]);
}

/**
 * Extracts anti-cluster metadata from either a saved Firestore/PaperInput object
 * (`quranQuestions`) or a `MarkazPrintSection` `GeneratedExamPaper` (`questions`).
 */
export function extractMetaFromSavedPaper(paper: unknown): AntiClusterPaperMeta {
  const rec = (paper ?? {}) as Record<string, unknown>;
  const rawQs = Array.isArray(rec.quranQuestions)
    ? rec.quranQuestions
    : Array.isArray(rec.questions)
      ? rec.questions
      : [];

  const slots: AntiClusterSlotMeta[] = rawQs.map((qRaw) => {
    const q = (qRaw ?? {}) as Record<string, unknown>;
    if (typeof q.surah_number === 'number') {
      const onlinePage = typeof q.online_page === 'number' ? q.online_page : 0;
      const printPage =
        typeof q.print_page === 'number' ? q.print_page : onlinePage > 0 ? onlinePage + 1 : 0;
      const info =
        (printPage > 0 ? getHafeziParaPage(printPage) : null) ??
        (onlinePage > 0 ? getHafeziParaPageFromOnline(onlinePage) : null);
      return {
        printPage,
        onlinePage,
        para: info?.para ?? 0,
        surah: q.surah_number,
        fromAyah: typeof q.from_ayah === 'number' ? q.from_ayah : 0,
      };
    }

    const parsed = parseQuestionRef(
      typeof q.surah === 'string' ? q.surah : undefined,
      typeof q.ayat === 'string' ? q.ayat : undefined,
      typeof q.page === 'string' || typeof q.page === 'number' ? String(q.page) : undefined
    );
    const onlinePage =
      typeof q.onlinePage === 'number'
        ? q.onlinePage
        : parsed.printPage && parsed.printPage > 1
          ? parsed.printPage - 1
          : 0;
    const printPage = parsed.printPage ?? (onlinePage > 0 ? onlinePage + 1 : 0);
    const info =
      (printPage > 0 ? getHafeziParaPage(printPage) : null) ??
      (onlinePage > 0 ? getHafeziParaPageFromOnline(onlinePage) : null);

    return {
      printPage,
      onlinePage,
      para: info?.para ?? 0,
      surah: parsed.surah ?? 0,
      fromAyah: parsed.fromAyah ?? 0,
    };
  });

  return {
    slots,
    hasSurahStart: slots.some((s) => s.fromAyah === 1),
  };
}

/**
 * Groups saved papers strictly by `(center/markaz + paraGroup/division)` so
 * different centers or exam groups NEVER mix, and runs `orderPapersAntiCluster`
 * independently inside each group.
 */
export function orderSavedPapersForPrint<T>(papers: readonly T[], seed = 20261226): T[] {
  if (papers.length <= 2) return [...papers];

  const groups = new Map<string, T[]>();
  const orderedKeys: string[] = [];

  for (const p of papers) {
    const rec = (p ?? {}) as Record<string, unknown>;
    const center = String(rec.markazId ?? rec.madrasa ?? rec.madrasaName ?? rec.markaz ?? '').trim();
    const div = String(rec.division ?? rec.paraGroup ?? rec.marhala ?? '').trim();
    const groupKey = `${center}||${div}`;
    let list = groups.get(groupKey);
    if (!list) {
      list = [];
      groups.set(groupKey, list);
      orderedKeys.push(groupKey);
    }
    list.push(p);
  }

  const out: T[] = [];
  for (const key of orderedKeys) {
    const list = groups.get(key)!;
    const groupSeed = (seed ^ createAntiClusterSeed(key)) >>> 0;
    out.push(...orderPapersAntiCluster(list, extractMetaFromSavedPaper, groupSeed));
  }
  return out;
}

/**
 * Computes consecutive ordering spread metrics (for scorecard telemetry & unit tests).
 */
export function computeOrderSpreadMetrics(
  metas: readonly AntiClusterPaperMeta[]
): OrderSpreadMetrics {
  let consecutiveAdjacentPairs = 0;
  let sequential3Runs = 0;
  const gaps: number[] = [];

  for (let i = 1; i < metas.length; i++) {
    const prev = metas[i - 1];
    const curr = metas[i];
    const sLen = Math.min(prev.slots.length, curr.slots.length);
    for (let s = 0; s < sLen; s++) {
      const diff = Math.abs(curr.slots[s].printPage - prev.slots[s].printPage);
      gaps.push(diff);
      if (diff <= 2) consecutiveAdjacentPairs++;
      if (i >= 2) {
        const d1 = prev.slots[s].printPage - metas[i - 2].slots[s].printPage;
        const d2 = curr.slots[s].printPage - prev.slots[s].printPage;
        if ((d1 > 0 && d2 > 0 && d1 <= 2 && d2 <= 2) || (d1 < 0 && d2 < 0 && d1 >= -2 && d2 >= -2)) {
          sequential3Runs++;
        }
      }
    }
  }

  if (gaps.length === 0) {
    return { consecutiveAdjacentPairs: 0, sequential3Runs: 0, minConsecutiveSlotGap: 0, medianConsecutiveSlotGap: 0 };
  }
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  const median = gaps.length % 2 === 0 ? Math.round((gaps[mid - 1] + gaps[mid]) / 2) : gaps[mid];
  return {
    consecutiveAdjacentPairs,
    sequential3Runs,
    minConsecutiveSlotGap: gaps[0],
    medianConsecutiveSlotGap: median,
  };
}
