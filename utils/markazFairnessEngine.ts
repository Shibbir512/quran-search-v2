/**
 * 100% Deterministic (Zero AI / Zero LLM API) Markaz-Wise Question Generator,
 * Two-Tier Anti-Repetition Engine, and Policy v2.2 Rule-Based Audit Classifier.
 *
 * - Tier 1: Hard Intra-Markaz uniqueness (zero overlapping ayah spans and zero
 *   duplicate canonical Mutashabihat group IDs per Markaz run).
 * - Tier 2: Global fairness tracker (lowest totalCount first — NEVER overridden
 *   by region diversity — exclude immediately preceding Markaz when alternatives
 *   exist, deterministic FNV-1a seeded tie-breaker per markazCode).
 * - Policy v2.2 hard checks: Q1 page-start rule, Three-Thirds ascending order,
 *   minimum 2-page gap, strictly interior Mutashabihat, 10–12 line target, and
 *   strict `'red'` classification on any violation, overlap, or pool-exhaustion duplicate.
 *   (C4 `snippet_ar` enforcement is intentionally deferred.)
 */
import type {
  DecadeId,
  DecadeMode,
  DifficultyLevel,
  MutashabihatEntry,
  PageRegion,
  QuestionHistoryRecord,
  QuestionRole,
  VerificationPolicy,
} from './mushafTypes';
import {
  createSeededRng,
  getFirstAyahLineOnPage,
  isValidQ1PageStart,
  paperHasSurahStart,
  type PolicyEngineContext,
  type RangeCandidate,
  type SelectedExamPaper,
  type SelectedQuestionItem,
} from './questionSelectionEngine';
import {
  DEFAULT_ELIGIBLE_RANGE,
  type EligibleRangeConfig,
} from '../src/lib/examPreFlightEngine';
import {
  assertPaperFollowsThreeThirdsAndOrder,
  buildAllDivisionSegments,
  isPageInRanges,
  type DivisionKey,
  type DivisionThirds,
  type PageRange,
} from '../src/lib/divisionSegments';
import {
  getHafeziParaPage,
  getHafeziParaPageFromOnline,
  getVerifiedPageRecord,
} from './mushafDataStore';
import {
  computeOrderSpreadMetrics,
  createAntiClusterSeed,
  orderPapersAntiCluster,
  orderSavedPapersForPrint,
  type AntiClusterPaperMeta,
  type AntiClusterSlotMeta,
  type OrderSpreadMetrics,
} from './paperAntiCluster';

export {
  computeOrderSpreadMetrics,
  createAntiClusterSeed,
  orderPapersAntiCluster,
  orderSavedPapersForPrint,
  type AntiClusterPaperMeta,
  type AntiClusterSlotMeta,
  type OrderSpreadMetrics,
};
import { isAllowedQuestionStart } from './duplicateStartGuard';
import {
  emptyUsageStats,
  incrementUsageStats,
  type ActivePaperUsageLike,
  type QuestionUsageStats,
  type ReusedRangeSummary,
  type UsageItemRef,
} from './questionUsageStatsStore';

export type AuditStatus = 'green' | 'yellow' | 'red';

export interface AyahSpanRef {
  surah_number: number;
  from_ayah: number;
  to_ayah: number;
}

export interface GlobalSavedSpanEntry {
  surah_number: number;
  from_ayah: number;
  to_ayah: number;
  online_page: number;
  start_line: number;
  markaz: string;
}

export interface ActiveGlobalIndex {
  exactRanges: Set<string>;
  spansBySurah: Map<number, GlobalSavedSpanEntry[]>;
  mutIds: Set<string>;
  paperSignatures: Set<string>;
  rangeCounts: Map<string, number>;
  rangeMarkazMap: Map<string, Set<string>>;
  totalActivePapers: number;
}

export interface ZeroDuplicateCapacityEstimate {
  q1StrictCount: number;
  q1TotalCount: number;
  q2Count: number;
  q3Count: number;
  recommendedMax: number;
  recommendedLabel: string;
}

export interface MarkazPaperAudit {
  status: AuditStatus;
  hardErrors: string[];
  softWarnings: string[];
  attempts: number;
  distinctRegions: number;
  chosenMutashabihatIds: string[];
  chosenCanonicalGroupIds: string[];
  maxGlobalReuse: number;
  /** Number of slots selected via Tier-2 (1–2 line shifted start variant) */
  shiftedVariantCount?: number;
  /** Number of slots reusing an exact range already saved in a different Markaz */
  crossMarkazExactReuseCount?: number;
  /** Number of slots overlapping a previously saved different-Markaz range */
  crossMarkazOverlapCount?: number;
  /** True when at least one slot is a valid 1–2 line shifted variant from another Markaz */
  shiftedFromOtherMarkaz?: boolean;
  /** Exact 0-based question slot indices (0, 1, 2) that are shifted variants from another Markaz */
  shiftedQuestionIndices?: number[];
  /** Neutral non-warning info notes (never trigger Yellow or Red status) */
  infoNotes?: string[];
}

export interface MarkazGeneratedPaper {
  setIndex: number;
  selected: SelectedExamPaper;
  audit: MarkazPaperAudit;
  seedUsed: number;
  usageRef: UsageItemRef;
}

export interface MarkazAuditScorecard {
  totalSets: number;
  intraMarkazDuplicates: number;
  intraMarkazMutDuplicates: number;
  greenCount: number;
  yellowCount: number;
  redCount: number;
  regionDistribution: Record<PageRegion, number>;
  regionDistributionPct: Record<PageRegion, number>;
  difficultyBalance: Record<DifficultyLevel, number>;
  difficultyBalancePct: Record<DifficultyLevel, number>;
  topReusedRanges: ReusedRangeSummary[];
  surahStartStats?: SurahStartStats;
  shiftedVariantCount?: number;
  crossMarkazExactReuseCount?: number;
  crossMarkazOverlapCount?: number;
  crossMarkazComboDuplicates?: number;
  /** Distinct Para coverage per slot, e.g. ["4/4", "4/4", "4/4"] */
  slotParaCoverage?: [string, string, string];
  /** Consecutive same-slot pairs within <= 2 Mushaf pages after anti-cluster ordering */
  consecutiveAdjacentPairs?: number;
  /** 3-paper monotonic sequential page runs on any slot */
  sequential3Runs?: number;
  minConsecutiveSlotGap?: number;
  medianConsecutiveSlotGap?: number;
  /** Eligible page count & target adaptive gap per slot */
  slotTargetGaps?: [number, number, number];
}

export type MarkazParaGroup = DecadeMode | 'p20_12' | 'p20_23' | 'p20_13';

export interface SurahStartQuotaOptions {
  /** Soft minimum distinct surah-start (from_ayah === 1) questions per markaz batch. Default: 2. */
  targetMin?: number;
  /** Soft maximum distinct surah-start (from_ayah === 1) questions per markaz batch. Default: 3. */
  targetMax?: number;
  /** Maximum surah-start questions inside any single exam paper. Default: 1. */
  maxPerPaper?: number;
}

export interface SurahStartStats {
  targetMin: number;
  targetMax: number;
  actual: number;
  poolAvailable: number;
  selectedRefs: string[];
  shortReason?: string;
}

export interface MarkazGenerationOptions {
  markazCode: string;
  markazName: string;
  markazZone: string;
  paraGroup: MarkazParaGroup;
  setCount: number;
  previousMarkazId?: string;
  marhala?: string;
  paraGroupLabel?: string;
  verificationPolicy?: VerificationPolicy;
  batchId?: string;
  examDate?: string;
  maxRegenerateAttempts?: number;
  eligibleRange?: EligibleRangeConfig;
  surahStartQuota?: SurahStartQuotaOptions;
  /** ALL active saved papers in Firestore (across every Markaz) for default global exclusion */
  activePapers?: ActivePaperUsageLike[];
  /** Optional pre-built ActiveGlobalIndex (avoids rebuilding during sequential runs) */
  globalIndex?: ActiveGlobalIndex;
}

export interface MarkazGenerationResult {
  papers: MarkazGeneratedPaper[];
  auditScorecard: MarkazAuditScorecard;
  nextUsageStatsPreview: QuestionUsageStats;
  markazSeed: number;
  surahStartStats: SurahStartStats;
}

export interface MarkazAuditContext {
  division?: DivisionKey;
  segmentsMap?: Record<DivisionKey, DivisionThirds>;
  pageFirstAyahLines?: Map<number, number>;
  usedSpansInMarkazBefore?: AyahSpanRef[];
  usedGroupsInMarkazBefore?: Set<string>;
  allowQ1StartRegionFallback?: boolean;
  /** C4 Guard 4: True when Q2/Q3 spoiler hiding hits the 4-word floor or dangling-particle rule -> yellow warning */
  spoilerConflict?: boolean;
  /** Global active Firestore index for cross-Markaz Yellow (vs intra-Markaz Red) classification */
  globalIndex?: ActiveGlobalIndex;
  /** Current Markaz identifier used to distinguish same-Markaz vs cross-Markaz reuse */
  currentMarkazId?: string;
  /** Current paper's shifted variant slot count (1–2 line shifted starts) */
  shiftedVariantCount?: number;
}

export const SPOILER_FLOOR_WARNING_BN =
  'মুতাশাবিহাত অংশ শুরু/শেষের খুব কাছাকাছি — প্রিভিউ যাচাই করুন';

export function hasVerifiedSnippetAr(entry: MutashabihatEntry): boolean {
  if (entry.snippet_ar && entry.snippet_ar.trim().length > 0) return true;
  return (entry.references || []).some((r) => Boolean(r.snippet_ar && r.snippet_ar.trim().length > 0));
}

/**
 * Deterministic 32-bit FNV-1a string hash -> reproducible seed per markazCode.
 * Never uses Math.random().
 */
export function createStringSeed(input: string): number {
  let hash = 0x811c9dc5;
  const text = (input || 'default_markaz').trim();
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function toBaseDecadeMode(mode: MarkazParaGroup): DecadeMode {
  if (mode === 'p20_12') return '1-10';
  if (mode === 'p20_23') return '11-20';
  if (mode === 'p20_13') return '1-10';
  return mode;
}

export function paraGroupToDivisionKey(mode: MarkazParaGroup): DivisionKey {
  switch (mode) {
    case '1-10':
      return 'p10_b1';
    case '11-20':
      return 'p10_b2';
    case '21-30':
      return 'p10_b3';
    case 'p20_12':
      return 'p20_12';
    case 'p20_23':
      return 'p20_23';
    case 'p20_13':
      return 'p20_13';
    case 'all_three':
    default:
      return 'p30';
  }
}

/**
 * Normalizes any Mutashabihat entry (primary ayah + references) into a single
 * deterministic canonical group ID so mirrored/duplicate entries with different
 * DB IDs cannot be reused inside the same paper or the same Markaz.
 */
export function canonicalMutashabihatGroupId(entry: MutashabihatEntry): string {
  const members = new Set<string>();
  members.add(`${entry.primary_surah}:${entry.primary_ayah}`);
  for (const ref of entry.references || []) {
    members.add(`${ref.surah_number}:${ref.ayah_number}`);
  }
  const sorted = Array.from(members).sort((a, b) => {
    const [as, aa] = a.split(':').map(Number);
    const [bs, ba] = b.split(':').map(Number);
    if (as !== bs) return as - bs;
    return aa - ba;
  });
  return `mgrp:${sorted.join('|')}`;
}

function getDefaultMarhalaForMode(mode: MarkazParaGroup): string {
  if (mode === 'all_three') return 'ত্রিশ পারা';
  if (mode === 'p20_12' || mode === 'p20_23' || mode === 'p20_13') return 'বিশ পারা';
  return 'দশ পারা';
}

function getDecadesForModeAndSet(
  mode: MarkazParaGroup,
  setIdx: number
): [DecadeId, DecadeId, DecadeId] {
  if (mode === 'all_three') return ['1-10', '11-20', '21-30'];
  // 20-Para groups strictly alternate 2:1 and 1:2 recipes across the two chosen decades
  if (mode === 'p20_12') {
    return setIdx % 2 === 0 ? ['1-10', '1-10', '11-20'] : ['1-10', '11-20', '11-20'];
  }
  if (mode === 'p20_23') {
    return setIdx % 2 === 0 ? ['11-20', '11-20', '21-30'] : ['11-20', '21-30', '21-30'];
  }
  if (mode === 'p20_13') {
    return setIdx % 2 === 0 ? ['1-10', '1-10', '21-30'] : ['1-10', '21-30', '21-30'];
  }
  return [mode, mode, mode];
}

export function spansOverlap(a: AyahSpanRef, b: AyahSpanRef): boolean {
  if (a.surah_number !== b.surah_number) return false;
  return a.from_ayah <= b.to_ayah && b.from_ayah <= a.to_ayah;
}

function rangesOverlap(a: RangeCandidate, b: RangeCandidate): boolean {
  return spansOverlap(a, b);
}

export function hasAnySpanOverlap(candidate: AyahSpanRef, usedSpans: AyahSpanRef[]): boolean {
  for (const s of usedSpans) {
    if (spansOverlap(candidate, s)) return true;
  }
  return false;
}

function parseDigitsEn(raw: string | number | undefined): string {
  if (raw === undefined || raw === null) return '';
  return String(raw)
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
    .replace(/[–—]/g, '-')
    .trim();
}

export function buildPaperSignatureFromQuestions(
  questions: Array<{ surah_number: number; from_ayah: number; to_ayah: number }>
): string {
  return questions.map((q) => `${q.surah_number}:${q.from_ayah}-${q.to_ayah}`).join('|');
}

/**
 * Builds a complete 3-level global exclusion index from ALL active Firestore papers
 * (across every Markaz, NOT scoped to examTitle):
 *  (a) exact ayah ranges + overlapping spans (with page/line for 1–2 line shift detection)
 *  (b) mutashabihatIds
 *  (c) full (Q1|Q2|Q3) paper signatures
 */
export function buildActiveGlobalIndex(
  activePapers: ActivePaperUsageLike[] = []
): ActiveGlobalIndex {
  const exactRanges = new Set<string>();
  const spansBySurah = new Map<number, GlobalSavedSpanEntry[]>();
  const mutIds = new Set<string>();
  const paperSignatures = new Set<string>();
  const rangeCounts = new Map<string, number>();
  const rangeMarkazMap = new Map<string, Set<string>>();

  for (const p of activePapers) {
    const mkz = (p.madrasa || p.markaz || 'saved').trim() || 'saved';
    const qSigs: string[] = [];

    for (const q of p.quranQuestions || []) {
      const surah = parseInt(parseDigitsEn(q.surah), 10);
      const ayatRaw = parseDigitsEn(q.ayat);
      const match = ayatRaw.match(/(\d+)(?:\s*-\s*(\d+))?/);
      if (!Number.isFinite(surah) || surah <= 0 || !match) continue;
      const fromAyah = parseInt(match[1], 10);
      const toAyah = match[2] ? parseInt(match[2], 10) : fromAyah;
      if (!Number.isFinite(fromAyah) || !Number.isFinite(toAyah)) continue;

      const rKey = `${surah}:${fromAyah}-${toAyah}`;
      qSigs.push(rKey);
      exactRanges.add(rKey);
      rangeCounts.set(rKey, (rangeCounts.get(rKey) ?? 0) + 1);
      if (!rangeMarkazMap.has(rKey)) rangeMarkazMap.set(rKey, new Set());
      rangeMarkazMap.get(rKey)!.add(mkz);

      const entry: GlobalSavedSpanEntry = {
        surah_number: surah,
        from_ayah: fromAyah,
        to_ayah: toAyah,
        online_page: Number.isFinite(q.onlinePage) ? Number(q.onlinePage) : 0,
        start_line: Number.isFinite(q.startLine) ? Number(q.startLine) : 0,
        markaz: mkz,
      };
      if (!spansBySurah.has(surah)) spansBySurah.set(surah, []);
      spansBySurah.get(surah)!.push(entry);

      if (Array.isArray(q.mutashabihatIds)) {
        for (const mId of q.mutashabihatIds) {
          if (mId) mutIds.add(mId);
        }
      }
    }

    if (qSigs.length === 3) {
      paperSignatures.add(qSigs.join('|'));
    }
  }

  return {
    exactRanges,
    spansBySurah,
    mutIds,
    paperSignatures,
    rangeCounts,
    rangeMarkazMap,
    totalActivePapers: activePapers.length,
  };
}

/**
 * Classifies how a candidate compares against existing spans (global saved papers):
 *  - 'unused': exact range absent AND zero ayah overlap
 *  - 'shifted_1_2': distinct `from_ayah..to_ayah` whose start line is shifted ±1..2 Mushaf lines
 *  - 'overlap_or_exact': exact duplicate OR overlap beyond a 1–2 line start shift
 */
function classifyGlobalSpanRelation(
  candidate: RangeCandidate,
  globalIndex?: ActiveGlobalIndex
): 'unused' | 'shifted_1_2' | 'overlap_or_exact' {
  if (!globalIndex) return 'unused';
  const rKey = candidate.id;
  if (globalIndex.exactRanges.has(rKey)) return 'overlap_or_exact';

  const existing = globalIndex.spansBySurah.get(candidate.surah_number);
  if (!existing || existing.length === 0) return 'unused';

  const overlapping = existing.filter((s) => spansOverlap(candidate, s));
  if (overlapping.length === 0) return 'unused';

  // Tier 2 valid ONLY if every overlapping saved span has a distinct start/end
  // AND its start line is shifted ±1..2 Mushaf lines on the same/adjacent page
  const allShifted = overlapping.every((s) => {
    const isDistinct = s.from_ayah !== candidate.from_ayah || s.to_ayah !== candidate.to_ayah;
    if (!isDistinct) return false;
    if (s.online_page > 0 && s.start_line > 0) {
      const absLineDelta =
        (candidate.metrics.start_page - s.online_page) * 15 +
        (candidate.metrics.start_line - s.start_line);
      return Math.abs(absLineDelta) >= 1 && Math.abs(absLineDelta) <= 2;
    }
    // Fallback when old saved doc lacks start_line metadata: allow ±1 ayah start shift
    const ayahDelta = Math.abs(candidate.from_ayah - s.from_ayah);
    return ayahDelta >= 1 && ayahDelta <= 2;
  });

  return allShifted ? 'shifted_1_2' : 'overlap_or_exact';
}

const capacityEstimateCache = new WeakMap<
  PolicyEngineContext,
  Map<string, ZeroDuplicateCapacityEstimate>
>();

/**
 * Estimates the recommended zero-duplicate max set count for a given division
 * by counting disjoint non-overlapping eligible passages in Q1, Q2, and Q3 segments.
 * Cached per `(context, paraGroup, eligibleRange)` so dropdown switches return in <1ms.
 */
export function estimateZeroDuplicateCapacity(
  context: PolicyEngineContext,
  paraGroup: MarkazParaGroup,
  eligibleRange: EligibleRangeConfig = DEFAULT_ELIGIBLE_RANGE
): ZeroDuplicateCapacityEstimate {
  const capKey = `${paraGroup}|${eligibleRange.startPage}-${eligibleRange.endPageStrict}-${eligibleRange.endSurahMax}:${eligibleRange.endAyahMax}`;
  let byKey = capacityEstimateCache.get(context);
  const hit = byKey?.get(capKey);
  if (hit) return hit;

  const divisionKey = paraGroupToDivisionKey(paraGroup);
  const seg = buildAllDivisionSegments(eligibleRange)[divisionKey];
  const pageFirstAyahLines = buildPageFirstAyahLines(context);

  const slotDecades = ((): { q1: DecadeId[]; q2: DecadeId[]; q3: DecadeId[] } => {
    switch (paraGroup) {
      case '1-10':
        return { q1: ['1-10'], q2: ['1-10'], q3: ['1-10'] };
      case '11-20':
        return { q1: ['11-20'], q2: ['11-20'], q3: ['11-20'] };
      case '21-30':
        return { q1: ['21-30'], q2: ['21-30'], q3: ['21-30'] };
      case 'p20_12':
        return { q1: ['1-10'], q2: ['1-10', '11-20'], q3: ['11-20'] };
      case 'p20_23':
        return { q1: ['11-20'], q2: ['11-20', '21-30'], q3: ['21-30'] };
      case 'p20_13':
        return { q1: ['1-10'], q2: ['1-10', '21-30'], q3: ['21-30'] };
      case 'all_three':
      default:
        return { q1: ['1-10'], q2: ['11-20'], q3: ['21-30'] };
    }
  })();

  const countDisjoint = (
    cands: RangeCandidate[],
    maxPerMut = true
  ): number => {
    const usedSpans: AyahSpanRef[] = [];
    const usedGroups = new Set<string>();
    const sorted = [...cands].sort((a, b) => {
      if (a.metrics.start_page !== b.metrics.start_page) return a.metrics.start_page - b.metrics.start_page;
      return a.metrics.start_line - b.metrics.start_line;
    });
    let count = 0;
    for (const c of sorted) {
      if (hasAnySpanOverlap(c, usedSpans)) continue;
      if (maxPerMut) {
        const freeMut = c.middleMutashabihat.find(
          (m) =>
            m.primary_ayah > c.from_ayah &&
            m.primary_ayah < c.to_ayah &&
            !usedGroups.has(canonicalMutashabihatGroupId(m))
        );
        if (!freeMut) continue;
        usedGroups.add(canonicalMutashabihatGroupId(freeMut));
      }
      usedSpans.push({ surah_number: c.surah_number, from_ayah: c.from_ayah, to_ayah: c.to_ayah });
      count++;
    }
    return count;
  };

  const q1Strict: RangeCandidate[] = [];
  const q1All: RangeCandidate[] = [];
  for (const d of slotDecades.q1) {
    for (const c of context.candidatesByDecade.get(d) || []) {
      if (c.metrics.line_count < 10 || c.metrics.line_count > 12) continue;
      if (!isAllowedQuestionStart(c.surah_number, c.from_ayah)) continue;
      if (!isPageInRanges(c.metrics.start_page, seg.q1Ranges)) continue;
      if (c.hasComplexMutashabihat) continue;
      const fl = pageFirstAyahLines.get(c.metrics.start_page) ?? 1;
      if (isValidQ1PageStart(c.metrics.start_line, fl, { allowStartRegionFallback: false })) {
        q1Strict.push(c);
        q1All.push(c);
      } else if (isValidQ1PageStart(c.metrics.start_line, fl, { allowStartRegionFallback: true })) {
        q1All.push(c);
      }
    }
  }

  const gatherMutSlot = (decs: DecadeId[], ranges: PageRange[]) => {
    const out: RangeCandidate[] = [];
    for (const d of decs) {
      for (const c of context.candidatesByDecade.get(d) || []) {
        if (c.metrics.line_count < 10 || c.metrics.line_count > 12) continue;
        if (!isAllowedQuestionStart(c.surah_number, c.from_ayah)) continue;
        if (!isPageInRanges(c.metrics.start_page, ranges)) continue;
        if (c.middleMutashabihat.some((m) => m.primary_ayah > c.from_ayah && m.primary_ayah < c.to_ayah)) {
          out.push(c);
        }
      }
    }
    return out;
  };

  const q1StrictCount = countDisjoint(q1Strict, false);
  const q1TotalCount = countDisjoint(q1All, false);
  const q2Count = countDisjoint(gatherMutSlot(slotDecades.q2, seg.q2Ranges), true);
  const q3Count = countDisjoint(gatherMutSlot(slotDecades.q3, seg.q3Ranges), true);
  const recommendedMax = Math.max(1, Math.min(q1TotalCount, q2Count, q3Count));
  const toBn = (n: number) => String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
  const recommendedLabel =
    recommendedMax >= 60
      ? `৬০–${toBn(Math.min(100, recommendedMax))} সেট`
      : `~${toBn(Math.max(1, recommendedMax - 5))}–${toBn(recommendedMax)} সেট`;

  const result: ZeroDuplicateCapacityEstimate = {
    q1StrictCount,
    q1TotalCount,
    q2Count,
    q3Count,
    recommendedMax,
    recommendedLabel,
  };
  if (!byKey) {
    byKey = new Map();
    capacityEstimateCache.set(context, byKey);
  }
  byKey.set(capKey, result);
  return result;
}

/**
 * Computes exact per-range frequency across ALL generated papers (Q1, Q2, Q3)
 * inside the current Markaz batch, sorted strictly descending (count >= 2 first).
 */
export function buildBatchTopReusedRanges(
  papers: MarkazGeneratedPaper[],
  limit = 5
): ReusedRangeSummary[] {
  const counts = new Map<string, { count: number; span: AyahSpanRef; lastMarkazId: string; lastUsedAt: string }>();
  const allSpans: Array<{ rKey: string; span: AyahSpanRef }> = [];
  for (const p of papers) {
    const mkz = p.selected.history_records[0]?.exam_center_code || '';
    const dt = p.selected.history_records[0]?.exam_date || '';
    for (const q of p.selected.questions) {
      const rKey = `${q.surah_number}:${q.from_ayah}-${q.to_ayah}`;
      const span = { surah_number: q.surah_number, from_ayah: q.from_ayah, to_ayah: q.to_ayah };
      allSpans.push({ rKey, span });
      const prev = counts.get(rKey);
      counts.set(rKey, {
        count: (prev?.count ?? 0) + 1,
        span,
        lastMarkazId: mkz,
        lastUsedAt: dt,
      });
    }
  }

  return Array.from(counts.entries())
    .map(([rangeKey, info]) => {
      let overlapCount = 0;
      for (const other of allSpans) {
        if (other.rKey !== rangeKey && spansOverlap(info.span, other.span)) {
          overlapCount++;
        }
      }
      return {
        rangeKey,
        totalCount: info.count,
        overlapCount,
        lastMarkazId: info.lastMarkazId,
        lastUsedAt: info.lastUsedAt,
      };
    })
    .sort((a, b) => {
      if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount;
      if (b.overlapCount !== a.overlapCount) return b.overlapCount - a.overlapCount;
      return a.rangeKey.localeCompare(b.rangeKey);
    })
    .slice(0, limit)
    .map(({ rangeKey, totalCount, lastMarkazId, lastUsedAt }) => ({
      rangeKey,
      totalCount,
      lastMarkazId,
      lastUsedAt,
    }));
}

function buildPageFirstAyahLines(context: PolicyEngineContext): Map<number, number> {
  const map = new Map<number, number>();
  if (context.mushafIndex?.pagesByNumber) {
    for (const [pageNum, page] of context.mushafIndex.pagesByNumber.entries()) {
      map.set(pageNum, getFirstAyahLineOnPage(page));
    }
  }
  return map;
}

interface SurahStartGlobalUsage {
  totalCount: number;
  usedInPrevMarkaz: boolean;
}

/**
 * Aggregates global usage at the surah level for `from_ayah === 1` ranges
 * so consecutive markazes rotate across distinct surahs rather than merely
 * switching range length (e.g., 15:1-10 -> 15:1-11).
 */
function buildSurahStartGlobalUsage(
  usageStats: QuestionUsageStats,
  previousMarkazId?: string
): Map<number, SurahStartGlobalUsage> {
  const map = new Map<number, SurahStartGlobalUsage>();
  for (const [rangeKey, stat] of Object.entries(usageStats.ranges || {})) {
    if (!stat || stat.totalCount <= 0) continue;
    const match = /^(\d+):1-\d+$/.exec(rangeKey);
    if (!match) continue;
    const surah = Number(match[1]);
    const prev = map.get(surah) ?? { totalCount: 0, usedInPrevMarkaz: false };
    prev.totalCount += stat.totalCount;
    if (previousMarkazId && stat.lastMarkazId === previousMarkazId) {
      prev.usedInPrevMarkaz = true;
    }
    map.set(surah, prev);
  }
  return map;
}

function pickBestUnusedMutashabihat(
  candidate: RangeCandidate,
  usedMutsInMarkaz: Set<string>,
  usedGroupsInMarkaz: Set<string>,
  excludeIds: Set<string>,
  excludeGroupIds: Set<string>,
  usageStats: QuestionUsageStats,
  previousMarkazId?: string
): MutashabihatEntry | null {
  const verifiedStrict = candidate.middleMutashabihat.filter((m) => {
    if (!(m.primary_ayah > candidate.from_ayah && m.primary_ayah < candidate.to_ayah)) return false;
    if (excludeIds.has(m.id)) return false;
    const grp = canonicalMutashabihatGroupId(m);
    if (excludeGroupIds.has(grp)) return false;
    return true;
  });
  if (verifiedStrict.length === 0) return null;

  const sorted = [...verifiedStrict].sort((a, b) => {
    const aGrp = canonicalMutashabihatGroupId(a);
    const bGrp = canonicalMutashabihatGroupId(b);
    const aIntra = usedMutsInMarkaz.has(a.id) || usedGroupsInMarkaz.has(aGrp) ? 1 : 0;
    const bIntra = usedMutsInMarkaz.has(b.id) || usedGroupsInMarkaz.has(bGrp) ? 1 : 0;
    if (aIntra !== bIntra) return aIntra - bIntra;

    const aStat = usageStats.mutashabihat[a.id];
    const bStat = usageStats.mutashabihat[b.id];
    const aPrev =
      previousMarkazId && aStat && aStat.totalCount > 0 && aStat.lastMarkazId === previousMarkazId
        ? 1
        : 0;
    const bPrev =
      previousMarkazId && bStat && bStat.totalCount > 0 && bStat.lastMarkazId === previousMarkazId
        ? 1
        : 0;
    if (aPrev !== bPrev) return aPrev - bPrev;

    const aCount = aStat?.totalCount ?? 0;
    const bCount = bStat?.totalCount ?? 0;
    if (aCount !== bCount) return aCount - bCount;

    return a.id.localeCompare(b.id);
  });

  return sorted[0];
}

function getCandidateGlobalMutCount(
  candidate: RangeCandidate,
  usageStats: QuestionUsageStats
): number {
  if (candidate.middleMutashabihat.length === 0) return 0;
  let minCount = Infinity;
  for (const m of candidate.middleMutashabihat) {
    const c = usageStats.mutashabihat[m.id]?.totalCount ?? 0;
    if (c < minCount) minCount = c;
  }
  return minCount === Infinity ? 0 : minCount;
}

interface RankedCandidate {
  candidate: RangeCandidate;
  tie: number;
  intraUsed: number;
  intraExactDup: number;
  intraCount: number;
  mutAllIntraUsed: number;
  /** 0 = Tier 1 (globally unused), 1 = Tier 2 (1–2 line shifted variant), 2 = Tier 3 (global overlap/exact) */
  globalTier: 0 | 1 | 2;
  /** 0 = not in immediately preceding paper, 1 = identical to immediately preceding paper's Q1/Q2/Q3 */
  isConsecutiveDup: number;
  /** Higher = further away (more papers ago) since last used in this Markaz */
  distanceFromRecent: number;
  fromPrevMarkaz: number;
  globalRangeCount: number;
  globalMutCount: number;
  q1StrictPageStart: number; // 0 = strict first line on page, 1 = fallback Lines 1-5
  /** 0 = uncovered Para (0), 1 = min usage < ideal, 2 = < ideal, 3 = >= ideal */
  paraBucket: number;
  /** 0 = >= baseTargetGap, 1 = >= baseTargetGap-1, 2 = >= 2, 3 = 1, 4 = 0 */
  gapBucket: number;
  /** Minimum distance (in sorted eligible Mushaf page rank) to any already-used page in this slot */
  minSlotGap: number;
}

function getCandidatePara(c: RangeCandidate): number {
  const pp = c.metrics.start_print_page ?? c.metrics.start_page + 1;
  return (
    getHafeziParaPage(pp)?.para ??
    getHafeziParaPageFromOnline(c.metrics.start_page)?.para ??
    0
  );
}

function minRankDistanceToUsed(
  page: number,
  usedPages: number[] | undefined,
  rankMap: Map<number, number> | undefined
): number {
  if (!usedPages || usedPages.length === 0) return 9999;
  const pRank = rankMap?.get(page);
  let best = Infinity;
  for (let i = 0; i < usedPages.length; i++) {
    const u = usedPages[i];
    const d =
      pRank !== undefined && rankMap?.has(u)
        ? Math.abs(pRank - rankMap.get(u)!)
        : Math.abs(page - u);
    if (d < best) best = d;
    if (best === 0) return 0;
  }
  return best === Infinity ? 9999 : best;
}

function rankCandidatesForMarkaz(
  pool: RangeCandidate[],
  role: 'q1' | 'q2' | 'q3',
  usedRangesInMarkaz: Set<string>,
  usedSpansInMarkaz: AyahSpanRef[],
  usedMutsInMarkaz: Set<string>,
  usedGroupsInMarkaz: Set<string>,
  usageStats: QuestionUsageStats,
  previousMarkazId: string | undefined,
  rng: () => number,
  options: {
    allowedRanges?: PageRange[];
    pageFirstAyahLines?: Map<number, number>;
    preferredRegions?: Set<PageRegion>;
    excludeMutIds?: Set<string>;
    excludeGroupIds?: Set<string>;
    allowQ1StartRegionFallback?: boolean;
    /** Case B exemption: allow Q1 from lines 1–15 when Q2 or Q3 starts at Ayah 1. */
    allowQ1AnyLine?: boolean;
    globalIndex?: ActiveGlobalIndex;
    intraRangeCounts?: Map<string, number>;
    lastPaperRangeSet?: Set<string>;
    lastUsedSetIdxMap?: Map<string, number>;
    currentSetIdx?: number;
    /** Stratified Para distribution & adaptive same-slot page gap (soft fairness tiers) */
    slotParaUsage?: Map<number, number>;
    slotEligParas?: Set<number>;
    slotParaIdeal?: number;
    slotUsedPages?: number[];
    slotPageRankMap?: Map<number, number>;
    slotTargetGap?: number;
  } = {}
): RankedCandidate[] {
  const {
    allowedRanges,
    pageFirstAyahLines,
    preferredRegions,
    excludeMutIds,
    excludeGroupIds,
    allowQ1StartRegionFallback = false,
    allowQ1AnyLine = false,
    globalIndex,
    intraRangeCounts,
    lastPaperRangeSet,
    lastUsedSetIdxMap,
    currentSetIdx = 0,
    slotParaUsage,
    slotEligParas,
    slotParaIdeal = 999,
    slotUsedPages,
    slotPageRankMap,
    slotTargetGap = 2,
  } = options;

  // Compute current minimum Para usage across eligible Paras for this slot
  let minParaUsage = 0;
  if (slotParaUsage && slotEligParas && slotEligParas.size > 0) {
    minParaUsage = Infinity;
    for (const para of slotEligParas) {
      const cnt = slotParaUsage.get(para) ?? 0;
      if (cnt < minParaUsage) minParaUsage = cnt;
    }
    if (!Number.isFinite(minParaUsage)) minParaUsage = 0;
  }

  const ranked: RankedCandidate[] = [];

  for (const c of pool) {
    // Hard Policy v2.2 length check: strictly 10-12 Mushaf lines
    if (c.metrics.line_count < 10 || c.metrics.line_count > 12) continue;

    // Exact-Duplicate Start Guard & Surah-Start Exception:
    // allow from_ayah === 1 (validated via rendered prefix); reject mid-surah verbatim duplicates.
    if (!isAllowedQuestionStart(c.surah_number, c.from_ayah)) continue;

    // Hard Policy v2.2 Three-Thirds page segment filter
    if (allowedRanges && !isPageInRanges(c.metrics.start_page, allowedRanges)) continue;

    let q1StrictPageStart = 0;
    if (role === 'q1') {
      if (c.hasComplexMutashabihat) continue;
      const firstLine = pageFirstAyahLines?.get(c.metrics.start_page) ?? 1;
      const strictOk = isValidQ1PageStart(c.metrics.start_line, firstLine, {
        allowStartRegionFallback: false,
      });
      if (!strictOk) {
        if (c.from_ayah === 1) {
          // Case A: Surah-start Q1 (from_ayah === 1) is exempt from page-start restriction (lines 1–15 allowed)
          q1StrictPageStart = 0;
        } else if (allowQ1AnyLine) {
          // Case B: Paper has Q2 or Q3 starting at Ayah 1 -> Q1 allowed on lines 1–15
          q1StrictPageStart = 1;
        } else if (
          allowQ1StartRegionFallback &&
          isValidQ1PageStart(c.metrics.start_line, firstLine, {
            allowStartRegionFallback: true,
          })
        ) {
          q1StrictPageStart = 1;
        } else {
          continue;
        }
      }
    } else {
      // Must have verified in-decade Mutashabihat strictly inside range
      const validMiddle = c.middleMutashabihat.filter((m) => {
        if (!(m.primary_ayah > c.from_ayah && m.primary_ayah < c.to_ayah)) return false;
        if (excludeMutIds && excludeMutIds.has(m.id)) return false;
        if (excludeGroupIds && excludeGroupIds.has(canonicalMutashabihatGroupId(m))) return false;
        return true;
      });
      if (validMiddle.length === 0) continue;
    }

    const rStat = usageStats.ranges[c.id];
    const hasOverlap = hasAnySpanOverlap(c, usedSpansInMarkaz);
    const intraExactDup = usedRangesInMarkaz.has(c.id) ? 1 : 0;
    const intraUsed = intraExactDup || hasOverlap ? 1 : 0;
    const intraCount = intraRangeCounts?.get(c.id) ?? 0;

    // 3-Tier global relation against ALL active Firestore papers (across every Markaz)
    const rel = classifyGlobalSpanRelation(c, globalIndex);
    const globalTier: 0 | 1 | 2 = rel === 'unused' ? 0 : rel === 'shifted_1_2' ? 1 : 2;

    const isConsecutiveDup = lastPaperRangeSet?.has(c.id) ? 1 : 0;
    const lastIdx = lastUsedSetIdxMap?.get(c.id);
    const distanceFromRecent = lastIdx === undefined ? 9999 : Math.max(0, currentSetIdx - lastIdx);

    const fromPrevMarkaz =
      previousMarkazId && rStat && rStat.totalCount > 0 && rStat.lastMarkazId === previousMarkazId
        ? 1
        : 0;
    const globalRangeCount = rStat?.totalCount ?? (globalIndex?.rangeCounts.get(c.id) ?? 0);
    const globalMutCount = role === 'q1' ? 0 : getCandidateGlobalMutCount(c, usageStats);
    const mutAllIntraUsed =
      role === 'q1'
        ? 0
        : c.middleMutashabihat.some((m) => {
              if (!(m.primary_ayah > c.from_ayah && m.primary_ayah < c.to_ayah)) return false;
              if (usedMutsInMarkaz.has(m.id)) return false;
              if (excludeMutIds && excludeMutIds.has(m.id)) return false;
              const grp = canonicalMutashabihatGroupId(m);
              if (usedGroupsInMarkaz.has(grp)) return false;
              if (excludeGroupIds && excludeGroupIds.has(grp)) return false;
              return true;
            })
          ? 0
          : 1;

    // Stratified Para coverage bucket (0 = uncovered Para, 1 = min usage < ideal, 2 = < ideal, 3 = >= ideal)
    const cPara = getCandidatePara(c);
    const paraCnt = slotParaUsage ? (slotParaUsage.get(cPara) ?? 0) : 0;
    const paraBucket = !slotParaUsage
      ? 0
      : paraCnt === 0
        ? 0
        : paraCnt < slotParaIdeal && paraCnt === minParaUsage
          ? 1
          : paraCnt < slotParaIdeal
            ? 2
            : 3;

    // Adaptive intra-Markaz same-slot page gap bucket (non-contiguous safe via sorted eligible page rank)
    const minSlotGap = minRankDistanceToUsed(
      c.metrics.start_page,
      slotUsedPages,
      slotPageRankMap
    );
    const gapBucket =
      !slotUsedPages || slotUsedPages.length === 0
        ? 0
        : minSlotGap >= slotTargetGap
          ? 0
          : minSlotGap >= Math.max(2, slotTargetGap - 1)
            ? 1
            : minSlotGap >= 2
              ? 2
              : minSlotGap === 1
                ? 3
                : 4;

    ranked.push({
      candidate: c,
      tie: rng(),
      intraUsed,
      intraExactDup,
      intraCount,
      mutAllIntraUsed,
      globalTier,
      isConsecutiveDup,
      distanceFromRecent,
      fromPrevMarkaz,
      globalRangeCount,
      globalMutCount,
      q1StrictPageStart,
      paraBucket,
      gapBucket,
      minSlotGap,
    });
  }

  ranked.sort((a, b) => {
    // Never repeat identical Q1/Q2/Q3 back-to-back on consecutive papers
    if (a.isConsecutiveDup !== b.isConsecutiveDup) {
      return a.isConsecutiveDup - b.isConsecutiveDup;
    }

    // Tier 1 (Intra-Markaz Hard Uniqueness): unused in current Markaz first
    if (a.intraUsed !== b.intraUsed) return a.intraUsed - b.intraUsed;

    // If falling back inside an exhausted Markaz, strictly prefer lowest intra-count & max distance!
    if (a.intraUsed === 1 && b.intraUsed === 1) {
      if (a.intraExactDup !== b.intraExactDup) return a.intraExactDup - b.intraExactDup;
      if (a.intraCount !== b.intraCount) return a.intraCount - b.intraCount;
      if (a.distanceFromRecent !== b.distanceFromRecent) {
        return b.distanceFromRecent - a.distanceFromRecent;
      }
    }

    if (role !== 'q1' && a.mutAllIntraUsed !== b.mutAllIntraUsed) {
      return a.mutAllIntraUsed - b.mutAllIntraUsed;
    }

    // 3-Tier Cross-Markaz Global Priority:
    //  0 = globally unused across all activePapers
    //  1 = 1–2 line shifted start variant (distinct from_ayah..to_ayah)
    //  2 = unavoidable bounded fallback
    if (globalIndex && a.globalTier !== b.globalTier) {
      return a.globalTier - b.globalTier;
    }

    // Exclude immediately preceding Markaz when alternatives exist
    if (a.fromPrevMarkaz !== b.fromPrevMarkaz) return a.fromPrevMarkaz - b.fromPrevMarkaz;

    // Lowest global totalCount ALWAYS beats region diversity & style preferences
    if (a.globalRangeCount !== b.globalRangeCount) {
      return a.globalRangeCount - b.globalRangeCount;
    }
    if (role !== 'q1' && a.globalMutCount !== b.globalMutCount) {
      return a.globalMutCount - b.globalMutCount;
    }

    // Prefer strict Q1 first-line-of-page over Lines 1-5 fallback within same fairness tier
    if (role === 'q1' && a.q1StrictPageStart !== b.q1StrictPageStart) {
      return a.q1StrictPageStart - b.q1StrictPageStart;
    }

    // Stratified Para distribution: cover every eligible Para (3+ / 6+ / 10) first and balance share
    if (a.paraBucket !== b.paraBucket) {
      return a.paraBucket - b.paraBucket;
    }

    // Adaptive intra-Markaz same-slot page gap (tiered soft preference; steepest drop on <=1 page)
    if (a.gapBucket !== b.gapBucket) {
      return a.gapBucket - b.gapBucket;
    }

    // Soft preference for Q1 having zero in-decade mutashabihat (tie-breaker only)
    if (role === 'q1') {
      const aHasInDec = a.candidate.inDecadeMutashabihat.length > 0 ? 1 : 0;
      const bHasInDec = b.candidate.inDecadeMutashabihat.length > 0 ? 1 : 0;
      if (aHasInDec !== bHasInDec) return aHasInDec - bHasInDec;
    }

    // Region diversity preference strictly as tie-breaker within equal totalCount/para/gap tier
    if (preferredRegions && preferredRegions.size > 0) {
      const aPref = preferredRegions.has(a.candidate.metrics.start_region) ? 0 : 1;
      const bPref = preferredRegions.has(b.candidate.metrics.start_region) ? 0 : 1;
      if (aPref !== bPref) return aPref - bPref;
    }

    // Prefer wider distance from already-used pages in the same slot within equal tier
    if (a.minSlotGap !== b.minSlotGap) {
      return b.minSlotGap - a.minSlotGap;
    }

    // Deterministic seeded tie-breaker per markazCode
    return a.tie - b.tie;
  });

  return ranked;
}

/**
 * Picks the best candidate respecting the optimal fairness tier (intraUsed,
 * mutAllIntraUsed, fromPrevMarkaz, globalRangeCount) FIRST, and applying
 * region-diversity / difficulty balance / soft surah-start deferral ONLY
 * within that lowest-usage tier.
 */
function isSameOptimalFairnessTier(item: RankedCandidate, top: RankedCandidate): boolean {
  return (
    item.isConsecutiveDup === top.isConsecutiveDup &&
    item.intraUsed === top.intraUsed &&
    item.intraCount === top.intraCount &&
    item.mutAllIntraUsed === top.mutAllIntraUsed &&
    item.globalTier === top.globalTier &&
    item.fromPrevMarkaz === top.fromPrevMarkaz &&
    item.globalRangeCount === top.globalRangeCount
  );
}

/**
 * Counts distinct surah numbers (`from_ayah === 1`) that have at least one
 * strictly Policy v2.2-eligible candidate in Q1 (page-start), Q2 (L6-15 + interior mut),
 * or Q3 (L6-15 + interior mut) across the marhala's segments and decades.
 */
function computeEligibleSurahStartPoolCount(
  context: PolicyEngineContext,
  paraGroup: MarkazParaGroup,
  divSegments: DivisionThirds,
  pageFirstAyahLines: Map<number, number>
): number {
  const slotDecades = ((): { q1: DecadeId[]; q2: DecadeId[]; q3: DecadeId[] } => {
    switch (paraGroup) {
      case '1-10':
        return { q1: ['1-10'], q2: ['1-10'], q3: ['1-10'] };
      case '11-20':
        return { q1: ['11-20'], q2: ['11-20'], q3: ['11-20'] };
      case '21-30':
        return { q1: ['21-30'], q2: ['21-30'], q3: ['21-30'] };
      case 'p20_12':
        return { q1: ['1-10'], q2: ['1-10', '11-20'], q3: ['11-20'] };
      case 'p20_23':
        return { q1: ['11-20'], q2: ['11-20', '21-30'], q3: ['21-30'] };
      case 'p20_13':
        return { q1: ['1-10'], q2: ['1-10', '21-30'], q3: ['21-30'] };
      case 'all_three':
      default:
        return { q1: ['1-10'], q2: ['11-20'], q3: ['21-30'] };
    }
  })();

  const distinctSurahs = new Set<number>();

  for (const d of slotDecades.q1) {
    for (const c of context.candidatesByDecade.get(d) || []) {
      if (c.from_ayah !== 1) continue;
      if (c.metrics.line_count < 10 || c.metrics.line_count > 12) continue;
      if (!isAllowedQuestionStart(c.surah_number, c.from_ayah)) continue;
      if (!isPageInRanges(c.metrics.start_page, divSegments.q1Ranges)) continue;
      if (c.hasComplexMutashabihat) continue;
      // Case A exemption: Ayah-1 Q1 is eligible across all Mushaf lines 1–15
      distinctSurahs.add(c.surah_number);
    }
  }

  const checkMidEndSlot = (decs: DecadeId[], ranges: PageRange[]) => {
    for (const d of decs) {
      for (const c of context.candidatesByDecade.get(d) || []) {
        if (c.from_ayah !== 1) continue;
        if (c.metrics.line_count < 10 || c.metrics.line_count > 12) continue;
        if (!isAllowedQuestionStart(c.surah_number, c.from_ayah)) continue;
        if (!isPageInRanges(c.metrics.start_page, ranges)) continue;
        if (c.metrics.start_line < 6 || c.metrics.start_line > 15) continue;
        if (!c.middleMutashabihat.some((m) => m.primary_ayah > c.from_ayah && m.primary_ayah < c.to_ayah)) {
          continue;
        }
        distinctSurahs.add(c.surah_number);
      }
    }
  };

  checkMidEndSlot(slotDecades.q2, divSegments.q2Ranges);
  checkMidEndSlot(slotDecades.q3, divSegments.q3Ranges);

  return distinctSurahs.size;
}

/**
 * Picks the highest-fairness unused surah-start (`from_ayah === 1`) candidate
 * for a given slot, strictly respecting Policy v2.2 rules (Q1 strict page-start;
 * Q2/Q3 strictly lines 6-15 + interior Mutashabihat), rotating by distinct
 * surah global usage first.
 */
function pickBestSurahStartCandidate(
  ranked: RankedCandidate[],
  role: 'q1' | 'q2' | 'q3',
  usedSurahStartsInMarkaz: Set<number>,
  surahStartGlobalUsage: Map<number, SurahStartGlobalUsage>
): RankedCandidate | null {
  const eligible: RankedCandidate[] = [];
  for (const r of ranked) {
    if (r.candidate.from_ayah !== 1) continue;
    if (r.intraUsed > 0) continue;
    if (usedSurahStartsInMarkaz.has(r.candidate.surah_number)) continue;
    if (role === 'q1') {
      if (r.q1StrictPageStart !== 0) continue;
    } else {
      if (r.mutAllIntraUsed > 0) continue;
      if (r.candidate.metrics.start_line < 6 || r.candidate.metrics.start_line > 15) continue;
    }
    eligible.push(r);
  }
  if (eligible.length === 0) return null;

  eligible.sort((a, b) => {
    const aSu = surahStartGlobalUsage.get(a.candidate.surah_number);
    const bSu = surahStartGlobalUsage.get(b.candidate.surah_number);
    const aPrev = aSu?.usedInPrevMarkaz ? 1 : 0;
    const bPrev = bSu?.usedInPrevMarkaz ? 1 : 0;
    if (aPrev !== bPrev) return aPrev - bPrev;
    const aTotal = aSu?.totalCount ?? 0;
    const bTotal = bSu?.totalCount ?? 0;
    if (aTotal !== bTotal) return aTotal - bTotal;
    if (a.fromPrevMarkaz !== b.fromPrevMarkaz) return a.fromPrevMarkaz - b.fromPrevMarkaz;
    if (a.globalRangeCount !== b.globalRangeCount) return a.globalRangeCount - b.globalRangeCount;
    if (a.globalMutCount !== b.globalMutCount) return a.globalMutCount - b.globalMutCount;
    return a.tie - b.tie;
  });

  return eligible[0];
}

/**
 * Within the same optimal fairness tier, optionally prefers non-surah-start
 * (`from_ayah > 1`) candidates so the markaz stays cleanly inside the soft
 * 2-3 quota and max 1 surah-start per paper without ever overriding fairness.
 */
/**
 * Strictly prioritizes non-surah-start (`from_ayah > 1`) candidates whenever a paper
 * already holds `maxSurahStartsPerPaper` surah-start question(s), falling back to
 * `from_ayah === 1` only if zero valid regular candidates remain (prevents NO_VALID_COMBINATION).
 */
function enforceMaxSurahStartPerPaper(
  ranked: RankedCandidate[],
  disallowSurahStart: boolean
): RankedCandidate[] {
  if (!disallowSurahStart || ranked.length <= 1) return ranked;
  const unusedRegular = ranked.filter(
    (r) => r.candidate.from_ayah > 1 && r.intraUsed === 0 && r.mutAllIntraUsed === 0
  );
  if (unusedRegular.length > 0) {
    const unusedRegularSet = new Set(unusedRegular);
    return [...unusedRegular, ...ranked.filter((r) => !unusedRegularSet.has(r))];
  }
  const anyRegular = ranked.filter((r) => r.candidate.from_ayah > 1);
  if (anyRegular.length > 0) {
    return [...anyRegular, ...ranked.filter((r) => r.candidate.from_ayah === 1)];
  }
  return ranked;
}

function preferNonSurahStartInTier(
  ranked: RankedCandidate[],
  shouldDeferSurahStart: boolean
): RankedCandidate[] {
  if (!shouldDeferSurahStart || ranked.length <= 1) return ranked;
  const top = ranked[0];
  const sameTier = ranked.filter((r) => isSameOptimalFairnessTier(r, top));
  if (sameTier.every((r) => r.candidate.from_ayah === 1)) return ranked;
  const regular = sameTier.filter((r) => r.candidate.from_ayah > 1);
  const starts = sameTier.filter((r) => r.candidate.from_ayah === 1);
  const rest = ranked.slice(sameTier.length);
  return [...regular, ...starts, ...rest];
}

function compareSurahStartFairness(
  a: { slot: 'q1' | 'q2' | 'q3'; entry: RankedCandidate },
  b: { slot: 'q1' | 'q2' | 'q3'; entry: RankedCandidate },
  surahStartGlobalUsage: Map<number, SurahStartGlobalUsage>
): number {
  const aSu = surahStartGlobalUsage.get(a.entry.candidate.surah_number);
  const bSu = surahStartGlobalUsage.get(b.entry.candidate.surah_number);
  const aPrev = aSu?.usedInPrevMarkaz ? 1 : 0;
  const bPrev = bSu?.usedInPrevMarkaz ? 1 : 0;
  if (aPrev !== bPrev) return aPrev - bPrev;
  const aTotal = aSu?.totalCount ?? 0;
  const bTotal = bSu?.totalCount ?? 0;
  if (aTotal !== bTotal) return aTotal - bTotal;
  if (a.entry.fromPrevMarkaz !== b.entry.fromPrevMarkaz) {
    return a.entry.fromPrevMarkaz - b.entry.fromPrevMarkaz;
  }
  if (a.entry.globalRangeCount !== b.entry.globalRangeCount) {
    return a.entry.globalRangeCount - b.entry.globalRangeCount;
  }
  if (a.entry.globalMutCount !== b.entry.globalMutCount) {
    return a.entry.globalMutCount - b.entry.globalMutCount;
  }
  const slotOrder = { q1: 0, q2: 1, q3: 2 };
  return slotOrder[a.slot] - slotOrder[b.slot];
}

function toSelectedItem(
  role: QuestionRole,
  candidate: RangeCandidate,
  chosenMut: MutashabihatEntry | null
): SelectedQuestionItem {
  const m = candidate.metrics;
  const verifiedStart = getVerifiedPageRecord(m.start_page);
  const verifiedEnd = getVerifiedPageRecord(m.end_page);

  const difficulty: DifficultyLevel =
    role === 'Q1_EASY'
      ? 'easy'
      : chosenMut && chosenMut.difficulty >= 4
        ? 'hard'
        : candidate.difficulty === 'easy'
          ? 'medium'
          : candidate.difficulty;

  return {
    role,
    surah_number: candidate.surah_number,
    from_ayah: candidate.from_ayah,
    to_ayah: candidate.to_ayah,
    ayat_range_label:
      candidate.from_ayah === candidate.to_ayah
        ? `${candidate.from_ayah}`
        : `${candidate.from_ayah}-${candidate.to_ayah}`,
    online_page: m.start_page,
    end_online_page: m.end_page,
    print_page: m.start_print_page ?? verifiedStart?.print_page,
    end_print_page: m.end_print_page ?? verifiedEnd?.print_page,
    start_line: m.start_line,
    end_line: m.end_line,
    line_count: m.line_count,
    start_region: m.start_region,
    juz_number: m.juz_number,
    decade: m.decade,
    crosses_page: m.crosses_page,
    difficulty,
    mutashabihat: role === 'Q1_EASY' ? [] : chosenMut ? [chosenMut] : [],
    verification_status: candidate.verification_status,
  };
}

/**
 * Pure Policy v2.2 Audit Classifier (Zero AI):
 * Classifies ANY Policy v2.2 violation, ayah overlap, canonical group duplicate,
 * or pool-exhaustion duplicate strictly as 'red'.
 * (C4 `snippet_ar` check is intentionally deferred.)
 */
export function auditMarkazPaper(
  selected: SelectedExamPaper,
  usageStats: QuestionUsageStats,
  usedRangesInMarkazBefore: Set<string>,
  usedMutsInMarkazBefore: Set<string>,
  attempts: number,
  auditContext: MarkazAuditContext = {}
): MarkazPaperAudit {
  const hardErrors: string[] = [];
  const softWarnings: string[] = [];

  const [q1, q2, q3] = selected.questions;
  const allQs = [q1, q2, q3];

  // Hard check 1: Length strictly 10-12 Mushaf lines & Exact-Duplicate Start Guard
  allQs.forEach((q, idx) => {
    if (q.line_count < 10 || q.line_count > 12) {
      hardErrors.push(`প্রশ্ন ${idx + 1}: লাইন সংখ্যা ${q.line_count} (অবশ্যই ১০–১২ লাইন হতে হবে)।`);
    }
    if (!isAllowedQuestionStart(q.surah_number, q.from_ayah)) {
      hardErrors.push(
        `প্রশ্ন ${idx + 1}: শুরুর আয়াত (${q.surah_number}:${q.from_ayah}) কুরআনে হুবহু পুনরাবৃত্ত (Exact-Duplicate Start Guard)।`
      );
    }
  });

  // Hard check 2: Q1 = easy (no Mutashabihat attached) & Q1 Page-Start Rule
  // Policy v2.2 refinement: exempt Q1 from lines 1–5 when ANY question (Q1/Q2/Q3) starts at Ayah 1.
  if (q1.difficulty !== 'easy' || q1.mutashabihat.length > 0) {
    hardErrors.push('প্রশ্ন ১ অবশ্যই সহজ (জটিল মুতাশাবিহাতমুক্ত) হতে হবে।');
  }
  const hasSurahStartInPaper = paperHasSurahStart(allQs);
  const q1FirstLine = auditContext.pageFirstAyahLines?.get(q1.online_page) ?? 1;
  if (
    !hasSurahStartInPaper &&
    !isValidQ1PageStart(q1.start_line, q1FirstLine, {
      allowStartRegionFallback: auditContext.allowQ1StartRegionFallback ?? true,
    })
  ) {
    hardErrors.push(
      `প্রশ্ন ১ পৃষ্ঠার শুরু থেকে হতে হবে (বর্তমান লাইন: ${q1.start_line}; অনুমোদিত লাইন ১–৫; তবে কোনো প্রশ্নে সূরার শুরু/আয়াত ১ থাকলে এই শর্ত প্রযোজ্য নয়)।`
    );
  }

  // Hard check 3: Q2 & Q3 strictly interior Mutashabihat & distinct canonical group IDs
  const q2StrictMuts = q2.mutashabihat.filter(
    (m) => m.primary_ayah > q2.from_ayah && m.primary_ayah < q2.to_ayah
  );
  const q3StrictMuts = q3.mutashabihat.filter(
    (m) => m.primary_ayah > q3.from_ayah && m.primary_ayah < q3.to_ayah
  );
  const q2MutIds = q2StrictMuts.map((m) => m.id);
  const q3MutIds = q3StrictMuts.map((m) => m.id);
  const q2GroupIds = q2StrictMuts.map((m) => canonicalMutashabihatGroupId(m));
  const q3GroupIds = q3StrictMuts.map((m) => canonicalMutashabihatGroupId(m));

  if (q2MutIds.length === 0) {
    hardErrors.push('প্রশ্ন ২-এ রেঞ্জের ভেতরে যাচাইকৃত মুতাশাবিহাত নেই।');
  }
  if (q3MutIds.length === 0) {
    hardErrors.push('প্রশ্ন ৩-এ রেঞ্জের ভেতরে যাচাইকৃত মুতাশাবিহাত নেই।');
  }

  // C4 Guard 4: Missing snippet_ar on Q2/Q3 Mutashabihat -> RED (blocks save)
  for (const m of q2StrictMuts) {
    if (!hasVerifiedSnippetAr(m)) {
      hardErrors.push(`প্রশ্ন ২-এ মুতাশাবিহাত (${m.id})-এর snippet_ar অনুপস্থিত।`);
    }
  }
  for (const m of q3StrictMuts) {
    if (!hasVerifiedSnippetAr(m)) {
      hardErrors.push(`প্রশ্ন ৩-এ মুতাশাবিহাত (${m.id})-এর snippet_ar অনুপস্থিত।`);
    }
  }
  if (auditContext.spoilerConflict) {
    softWarnings.push(SPOILER_FLOOR_WARNING_BN);
  }

  const sharedMutIds = q2MutIds.filter((id) => q3MutIds.includes(id));
  if (sharedMutIds.length > 0) {
    hardErrors.push(`প্রশ্ন ২ ও ৩-এ একই মুতাশাবিহাত ID ব্যবহৃত হয়েছে (${sharedMutIds.join(', ')})।`);
  }
  const sharedGroupIds = q2GroupIds.filter((g) => q3GroupIds.includes(g));
  if (sharedGroupIds.length > 0) {
    hardErrors.push(
      `প্রশ্ন ২ ও ৩-এ একই মুতাশাবিহাত গ্রুপ পুনরাবৃত্ত হয়েছে (${sharedGroupIds.join(', ')})।`
    );
  }

  // Hard check 4: Policy v2.2 Three-Thirds ascending order & minimum 2-page gap
  const resolvedDivision = auditContext.division ?? selected.division;
  if (resolvedDivision) {
    try {
      assertPaperFollowsThreeThirdsAndOrder(
        resolvedDivision,
        [q1.online_page, q2.online_page, q3.online_page],
        auditContext.segmentsMap ?? buildAllDivisionSegments(DEFAULT_ELIGIBLE_RANGE)
      );
    } catch (err) {
      hardErrors.push(err instanceof Error ? err.message : String(err));
    }
  } else {
    if (!(q1.online_page < q2.online_page && q2.online_page < q3.online_page)) {
      hardErrors.push(
        `ধারাবাহিকতা ভঙ্গ হয়েছে (${q1.online_page}, ${q2.online_page}, ${q3.online_page})। অবশ্যই Q1 < Q2 < Q3 হতে হবে।`
      );
    }
    if (q2.online_page - q1.online_page < 2 || q3.online_page - q2.online_page < 2) {
      hardErrors.push(
        `দুটি প্রশ্নের মধ্যে কমপক্ষে ২ পেইজের ব্যবধান থাকতে হবে (${q1.online_page}, ${q2.online_page}, ${q3.online_page})।`
      );
    }
  }

  // Hard check 5: Distinct non-overlapping ranges inside the same paper
  const qRanges = allQs.map((q) => `${q.surah_number}:${q.from_ayah}-${q.to_ayah}`);
  if (new Set(qRanges).size < 3) {
    hardErrors.push('একই প্রশ্নপত্রে একই আয়াত রেঞ্জ পুনরাবৃত্ত হয়েছে।');
  }
  for (let i = 0; i < allQs.length; i++) {
    for (let j = i + 1; j < allQs.length; j++) {
      if (spansOverlap(allQs[i], allQs[j])) {
        hardErrors.push(
          `একই প্রশ্নপত্রে প্রশ্ন ${i + 1} ও ${j + 1} এর আয়াত ওভারল্যাপ করেছে (সূরা ${allQs[i].surah_number})।`
        );
      }
    }
  }

  // Hard check 6: Intra-Markaz uniqueness (exact ranges, overlapping ayahs, canonical mut groups)
  const dupRange = qRanges.filter((r) => usedRangesInMarkazBefore.has(r));
  if (dupRange.length > 0) {
    hardErrors.push(`একই মারকাযে ডুপ্লিকেট রেঞ্জ ব্যবহৃত হয়েছে: ${dupRange.join(', ')}।`);
  }
  if (auditContext.usedSpansInMarkazBefore && auditContext.usedSpansInMarkazBefore.length > 0) {
    allQs.forEach((q, idx) => {
      if (hasAnySpanOverlap(q, auditContext.usedSpansInMarkazBefore!)) {
        const key = `${q.surah_number}:${q.from_ayah}-${q.to_ayah}`;
        if (!dupRange.includes(key)) {
          hardErrors.push(`একই মারকাযে প্রশ্ন ${idx + 1} (${key}) এর আয়াত পূর্বে ব্যবহৃত প্রশ্নের সাথে ওভারল্যাপ করেছে।`);
        }
      }
    });
  }

  const chosenMutIds = Array.from(new Set([...q2MutIds, ...q3MutIds]));
  const chosenCanonicalGroupIds = Array.from(new Set([...q2GroupIds, ...q3GroupIds]));

  const dupGroupIds = chosenCanonicalGroupIds.filter((g) =>
    auditContext.usedGroupsInMarkazBefore?.has(g)
  );
  const dupMuts = chosenMutIds.filter((id) => usedMutsInMarkazBefore.has(id));
  if (dupGroupIds.length > 0 || dupMuts.length > 0) {
    const label = dupGroupIds.length > 0 ? dupGroupIds.join(', ') : dupMuts.join(', ');
    hardErrors.push(`একই মারকাযে একই মুতাশাবিহাত গ্রুপ পুনরায় ব্যবহৃত হয়েছে (${label})।`);
  }

  // Region diversity check
  const regions = new Set(allQs.map((q) => q.start_region));
  if (regions.size === 1) {
    hardErrors.push('একই প্রশ্নপত্রে তিনটি প্রশ্নই পৃষ্ঠার একই অংশ থেকে শুরু হয়েছে।');
  } else if (regions.size === 2) {
    softWarnings.push('শুরুর পৃষ্ঠা-অংশ ৩টির মধ্যে ২টি ভিন্ন (আদর্শ ৩টি ভিন্ন অংশ)।');
  }

  // Soft check 1: Q2 & Q3 difficulty balance
  // - hard + hard -> Yellow warning (unfair to examinees)
  // - medium + medium -> neutral info note (mathematically unavoidable when hard pool is limited)
  const infoNotes: string[] = [];
  if (q2.difficulty === q3.difficulty) {
    if (q2.difficulty === 'medium') {
      infoNotes.push('প্রশ্ন ২ ও ৩ উভয়ই মধ্যম (কঠিন পুল সীমিত)');
    } else if (q2.difficulty === 'hard') {
      softWarnings.push('প্রশ্ন ২ ও ৩ উভয়ই কঠিন — ভারসাম্যের জন্য একটি মধ্যম নেওয়া উত্তম।');
    } else {
      softWarnings.push(`প্রশ্ন ২ ও ৩ একই কঠিনতার স্তরে (${q2.difficulty}) পড়েছে।`);
    }
  }

  // Soft check 2: Cross-Markaz exact reuse (Yellow) vs 1–2 line shifted variant (Green + Info Badge)
  let maxGlobalReuse = 0;
  let crossMarkazExactReuseCount = 0;
  let crossMarkazOverlapCount = 0;
  let crossMarkazSevereOverlapCount = 0;
  const shiftedQuestionIndices: number[] = [];
  const gIdx = auditContext.globalIndex;
  const curMkz = (auditContext.currentMarkazId || '').trim();

  for (let i = 0; i < allQs.length; i++) {
    const q = allQs[i];
    const rKey = qRanges[i];
    const cnt = usageStats.ranges[rKey]?.totalCount ?? (gIdx?.rangeCounts.get(rKey) ?? 0);
    if (cnt > maxGlobalReuse) maxGlobalReuse = cnt;

    if (gIdx) {
      if (gIdx.exactRanges.has(rKey)) {
        const markazes = gIdx.rangeMarkazMap.get(rKey);
        const usedByOther = !curMkz || !markazes || Array.from(markazes).some((m) => m !== curMkz);
        if (usedByOther) crossMarkazExactReuseCount++;
      } else {
        const surahSpans = gIdx.spansBySurah.get(q.surah_number);
        const overlapping = surahSpans ? surahSpans.filter((s) => spansOverlap(q, s)) : [];
        if (overlapping.length > 0) {
          crossMarkazOverlapCount++;
          const isAllShifted12 = overlapping.every((s) => {
            const isDistinct = s.from_ayah !== q.from_ayah || s.to_ayah !== q.to_ayah;
            if (!isDistinct) return false;
            if (s.online_page > 0 && s.start_line > 0) {
              const absLineDelta = (q.online_page - s.online_page) * 15 + (q.start_line - s.start_line);
              return Math.abs(absLineDelta) >= 1 && Math.abs(absLineDelta) <= 2;
            }
            const ayahDelta = Math.abs(q.from_ayah - s.from_ayah);
            return ayahDelta >= 1 && ayahDelta <= 2;
          });
          if (isAllShifted12) {
            shiftedQuestionIndices.push(i);
          } else {
            crossMarkazSevereOverlapCount++;
          }
        }
      }
    }
  }

  const shiftedFromOtherMarkaz = shiftedQuestionIndices.length > 0;
  const shiftedVariantCount = auditContext.shiftedVariantCount ?? shiftedQuestionIndices.length;

  if (crossMarkazExactReuseCount > 0) {
    softWarnings.push(
      `অন্য মারকাযে পূর্ব-ব্যবহৃত ${crossMarkazExactReuseCount}টি রেঞ্জ (পুল সীমার কারণে পুনঃব্যবহার)।`
    );
  } else if (maxGlobalReuse >= 2) {
    softWarnings.push(`বৈশ্বিকভাবে বেশি ব্যবহৃত রেঞ্জ (পূর্বে ${maxGlobalReuse} বার)।`);
  }
  if (crossMarkazSevereOverlapCount > 0) {
    softWarnings.push(
      `অন্য মারকাযের সাথে ${crossMarkazSevereOverlapCount}টি আংশিক ওভারল্যাপ (২ লাইনের বেশি)।`
    );
  }
  if (shiftedFromOtherMarkaz) {
    infoNotes.push(`অন্য মারকায থেকে শিফটেড (${shiftedQuestionIndices.length}টি প্রশ্ন)`);
  }

  const status: AuditStatus =
    hardErrors.length > 0 ? 'red' : softWarnings.length > 0 ? 'yellow' : 'green';

  return {
    status,
    hardErrors,
    softWarnings,
    attempts,
    distinctRegions: regions.size,
    chosenMutashabihatIds: chosenMutIds,
    chosenCanonicalGroupIds,
    maxGlobalReuse,
    shiftedVariantCount,
    crossMarkazExactReuseCount,
    crossMarkazOverlapCount,
    shiftedFromOtherMarkaz,
    shiftedQuestionIndices,
    infoNotes,
  };
}

function buildScorecard(
  papers: MarkazGeneratedPaper[],
  _usageStats: QuestionUsageStats,
  globalIndex?: ActiveGlobalIndex
): MarkazAuditScorecard {
  const totalSets = papers.length;
  const seenRanges = new Set<string>();
  const seenSpans: AyahSpanRef[] = [];
  const seenGroups = new Set<string>();
  let intraMarkazDuplicates = 0;
  let intraMarkazMutDuplicates = 0;
  let greenCount = 0;
  let yellowCount = 0;
  let redCount = 0;
  let shiftedVariantCount = 0;
  let crossMarkazExactReuseCount = 0;
  let crossMarkazOverlapCount = 0;
  let crossMarkazComboDuplicates = 0;

  const regionDistribution: Record<PageRegion, number> = { start: 0, middle: 0, end: 0 };
  const difficultyBalance: Record<DifficultyLevel, number> = { easy: 0, medium: 0, hard: 0 };

  for (const item of papers) {
    if (item.audit.status === 'green') greenCount++;
    else if (item.audit.status === 'yellow') yellowCount++;
    else redCount++;

    shiftedVariantCount += item.audit.shiftedVariantCount ?? 0;
    crossMarkazExactReuseCount += item.audit.crossMarkazExactReuseCount ?? 0;
    crossMarkazOverlapCount += item.audit.crossMarkazOverlapCount ?? 0;

    if (globalIndex) {
      const sig = buildPaperSignatureFromQuestions(item.selected.questions);
      if (globalIndex.paperSignatures.has(sig)) {
        crossMarkazComboDuplicates++;
      }
    }

    for (const q of item.selected.questions) {
      const rKey = `${q.surah_number}:${q.from_ayah}-${q.to_ayah}`;
      if (seenRanges.has(rKey) || hasAnySpanOverlap(q, seenSpans)) {
        intraMarkazDuplicates++;
      } else {
        seenRanges.add(rKey);
        seenSpans.push({
          surah_number: q.surah_number,
          from_ayah: q.from_ayah,
          to_ayah: q.to_ayah,
        });
      }

      regionDistribution[q.start_region] = (regionDistribution[q.start_region] ?? 0) + 1;
      difficultyBalance[q.difficulty] = (difficultyBalance[q.difficulty] ?? 0) + 1;
    }

    for (const gId of item.audit.chosenCanonicalGroupIds) {
      if (seenGroups.has(gId)) intraMarkazMutDuplicates++;
      else seenGroups.add(gId);
    }
  }

  const totalQs = Math.max(1, totalSets * 3);
  const regionDistributionPct: Record<PageRegion, number> = {
    start: Math.round((regionDistribution.start / totalQs) * 100),
    middle: Math.round((regionDistribution.middle / totalQs) * 100),
    end: Math.round((regionDistribution.end / totalQs) * 100),
  };
  const difficultyBalancePct: Record<DifficultyLevel, number> = {
    easy: Math.round((difficultyBalance.easy / totalQs) * 100),
    medium: Math.round((difficultyBalance.medium / totalQs) * 100),
    hard: Math.round((difficultyBalance.hard / totalQs) * 100),
  };

  return {
    totalSets,
    intraMarkazDuplicates,
    intraMarkazMutDuplicates,
    greenCount,
    yellowCount,
    redCount,
    regionDistribution,
    regionDistributionPct,
    difficultyBalance,
    difficultyBalancePct,
    topReusedRanges: buildBatchTopReusedRanges(papers, 5),
    shiftedVariantCount,
    crossMarkazExactReuseCount,
    crossMarkazOverlapCount,
    crossMarkazComboDuplicates,
  };
}

/**
 * Generates a Markaz-focused batch (1..100 sets) with:
 * - Zero AI / Zero Math.random()
 * - Tier 1 hard intra-Markaz uniqueness (overlapping ayahs & canonical mut groups)
 * - Tier 2 global fairness via questionUsageStats (lowest totalCount ALWAYS wins)
 * - Policy v2.2 enforcement: Q1 page-start, Three-Thirds ascending order, >= 2 page gap,
 *   strictly interior Mutashabihat, and strict 'red' classification on any violation.
 */
function createMarkazBatchRunner(
  context: PolicyEngineContext,
  options: MarkazGenerationOptions,
  usageStats: QuestionUsageStats = emptyUsageStats()
): { safeSetCount: number; runStep: (setIdx: number) => void; finalize: () => MarkazGenerationResult } {
  const safeSetCount = Math.min(100, Math.max(1, Math.floor(options.setCount)));
  const maxAttempts = Math.min(5, Math.max(1, options.maxRegenerateAttempts ?? 3));
  const markazId = (options.markazCode || options.markazName || 'markaz').trim();
  // Markaz-specific deterministic seed offset so Markaz B never traverses in the exact same order as Markaz A
  const markazSeed = createStringSeed(
    `${markazId}|${options.markazName || ''}|${options.paraGroup}|${options.batchId || ''}`
  );
  const previousMarkazId = options.previousMarkazId ?? usageStats.lastMarkazId;
  const globalIndex: ActiveGlobalIndex | undefined =
    options.globalIndex ??
    (options.activePapers && options.activePapers.length > 0
      ? buildActiveGlobalIndex(options.activePapers)
      : undefined);
  const verificationPolicy: VerificationPolicy = options.verificationPolicy ?? 'verified_only';
  const baseDecadeMode = toBaseDecadeMode(options.paraGroup);
  const divisionKey = paraGroupToDivisionKey(options.paraGroup);
  const segmentsMap = buildAllDivisionSegments(options.eligibleRange ?? DEFAULT_ELIGIBLE_RANGE);
  const divSegments = segmentsMap[divisionKey];
  const pageFirstAyahLines = buildPageFirstAyahLines(context);
  const resolvedMarhala = options.marhala || getDefaultMarhalaForMode(options.paraGroup);
  const examDate = options.examDate || new Date().toISOString().slice(0, 10);

  const usedRangesInMarkaz = new Set<string>();
  const usedSpansInMarkaz: AyahSpanRef[] = [];
  const usedMutsInMarkaz = new Set<string>();
  const usedGroupsInMarkaz = new Set<string>();
  const usedSurahStartsInMarkaz = new Set<number>();
  const intraRangeCounts = new Map<string, number>();
  const lastUsedSetIdxMap = new Map<string, number>();
  const generatedPaperSignatures = new Set<string>();
  let lastPaperRangeSet = new Set<string>();
  const generatedPapers: MarkazGeneratedPaper[] = [];

  // Full-slot eligible Paras & sorted distinct Mushaf pages for stratified Para coverage
  // and non-contiguous-safe adaptive same-slot page gap (works for 10, 20 incl. p20_13, and 30-Para).
  const slotRangeLists: [PageRange[], PageRange[], PageRange[]] = [
    divSegments.q1Ranges,
    divSegments.q2Ranges,
    divSegments.q3Ranges,
  ];
  const slotDecadeSets = ((): [DecadeId[], DecadeId[], DecadeId[]] => {
    switch (options.paraGroup) {
      case '1-10':
        return [['1-10'], ['1-10'], ['1-10']];
      case '11-20':
        return [['11-20'], ['11-20'], ['11-20']];
      case '21-30':
        return [['21-30'], ['21-30'], ['21-30']];
      case 'p20_12':
        return [['1-10'], ['1-10', '11-20'], ['11-20']];
      case 'p20_23':
        return [['11-20'], ['11-20', '21-30'], ['21-30']];
      case 'p20_13':
        return [['1-10'], ['1-10', '21-30'], ['21-30']];
      case 'all_three':
      default:
        return [['1-10'], ['11-20'], ['21-30']];
    }
  })();

  const slotEligParas: [Set<number>, Set<number>, Set<number>] = [new Set(), new Set(), new Set()];
  const slotPageSets: [Set<number>, Set<number>, Set<number>] = [new Set(), new Set(), new Set()];
  for (let s = 0; s < 3; s++) {
    for (const dec of slotDecadeSets[s]) {
      for (const c of context.candidatesByDecade.get(dec) || []) {
        if (c.metrics.line_count < 10 || c.metrics.line_count > 12) continue;
        if (!isAllowedQuestionStart(c.surah_number, c.from_ayah)) continue;
        if (!isPageInRanges(c.metrics.start_page, slotRangeLists[s])) continue;
        if (s === 0 && c.hasComplexMutashabihat) continue;
        if (
          s > 0 &&
          !c.middleMutashabihat.some((m) => m.primary_ayah > c.from_ayah && m.primary_ayah < c.to_ayah)
        ) {
          continue;
        }
        slotPageSets[s].add(c.metrics.start_page);
        const para = getCandidatePara(c);
        if (para > 0) slotEligParas[s].add(para);
      }
    }
  }
  const slotPageRankMaps: [Map<number, number>, Map<number, number>, Map<number, number>] = [
    new Map(),
    new Map(),
    new Map(),
  ];
  const slotTargetGaps: [number, number, number] = [2, 2, 2];
  for (let s = 0; s < 3; s++) {
    const sortedPages = Array.from(slotPageSets[s]).sort((a, b) => a - b);
    sortedPages.forEach((pg, idx) => slotPageRankMaps[s].set(pg, idx));
    const distinctCount = sortedPages.length;
    slotTargetGaps[s] = Math.max(
      2,
      Math.min(8, Math.floor(distinctCount / Math.max(1, safeSetCount)))
    );
  }
  const slotParaIdeals: [number, number, number] = [
    Math.ceil(safeSetCount / Math.max(1, slotEligParas[0].size)),
    Math.ceil(safeSetCount / Math.max(1, slotEligParas[1].size)),
    Math.ceil(safeSetCount / Math.max(1, slotEligParas[2].size)),
  ];
  const slotParaUsage: [Map<number, number>, Map<number, number>, Map<number, number>] = [
    new Map(),
    new Map(),
    new Map(),
  ];
  const slotUsedPages: [number[], number[], number[]] = [[], [], []];

  // Soft Surah-Start Quota (best-effort, subordinate to all Policy v2.2 hard rules)
  const rawMin = Math.max(0, Math.floor(options.surahStartQuota?.targetMin ?? 2));
  const rawMax = Math.max(rawMin, Math.floor(options.surahStartQuota?.targetMax ?? 3));
  const effectiveTargetMax = Math.min(rawMax, safeSetCount);
  const effectiveTargetMin = Math.min(rawMin, safeSetCount);
  const maxSurahStartsPerPaper = Math.max(
    1,
    Math.floor(options.surahStartQuota?.maxPerPaper ?? 1)
  );
  const surahStartPoolAvailable = computeEligibleSurahStartPoolCount(
    context,
    options.paraGroup,
    divSegments,
    pageFirstAyahLines
  );
  const surahStartGlobalUsage = buildSurahStartGlobalUsage(usageStats, previousMarkazId);
  let surahStartBacktrackCount = 0;

  const runStep = (setIdx: number) => {
    const [d1, d2, d3] = getDecadesForModeAndSet(options.paraGroup, setIdx);
    const pool1 = context.candidatesByDecade.get(d1) || [];
    const pool2 = context.candidatesByDecade.get(d2) || [];
    const pool3 = context.candidatesByDecade.get(d3) || [];

    const wantsSurahStartOnSet =
      rawMax > 0 &&
      usedSurahStartsInMarkaz.size < effectiveTargetMax &&
      surahStartPoolAvailable > usedSurahStartsInMarkaz.size;

    const assemblePaper = (
      attemptSeed: number,
      bestAttempts: number,
      boostSlot: 'q1' | 'q2' | 'q3' | 'none',
      deferExtraSurahStarts: boolean
    ): MarkazGeneratedPaper | null => {
      const rng = createSeededRng(attemptSeed);

      // Q1 Policy v2.2: strict first-line-of-page first; fall back to Lines 1–5 only when exhausted
      const baseRankOpts = {
        pageFirstAyahLines,
        globalIndex,
        intraRangeCounts,
        lastPaperRangeSet,
        lastUsedSetIdxMap,
        currentSetIdx: setIdx,
      };
      const slotSpreadOpts = (sIdx: 0 | 1 | 2) => ({
        slotParaUsage: slotParaUsage[sIdx],
        slotEligParas: slotEligParas[sIdx],
        slotParaIdeal: slotParaIdeals[sIdx],
        slotUsedPages: slotUsedPages[sIdx],
        slotPageRankMap: slotPageRankMaps[sIdx],
        slotTargetGap: slotTargetGaps[sIdx],
      });
      // Case B: when Q2 or Q3 is boosted to a Surah-start (from_ayah === 1), Q1 may come from lines 1–15
      const q1ExemptByBoost = boostSlot === 'q2' || boostSlot === 'q3';
      let rankedQ1 = rankCandidatesForMarkaz(
        pool1,
        'q1',
        usedRangesInMarkaz,
        usedSpansInMarkaz,
        usedMutsInMarkaz,
        usedGroupsInMarkaz,
        usageStats,
        previousMarkazId,
        rng,
        {
          ...baseRankOpts,
          ...slotSpreadOpts(0),
          allowedRanges: divSegments.q1Ranges,
          preferredRegions: new Set<PageRegion>(['start']),
          allowQ1StartRegionFallback: false,
          allowQ1AnyLine: q1ExemptByBoost,
        }
      );

      // If no unused strict first-line Q1 exists (or Tier-1/2 unused shifted Q1 exists on L1-5, or Case B allows L1-15),
      // allow Lines 1-5 fallback (or lines 1-15 when boosted Q2/Q3 starts at Ayah 1).
      if (
        rankedQ1.length === 0 ||
        rankedQ1[0].intraUsed > 0 ||
        (globalIndex && rankedQ1[0].globalTier >= 2)
      ) {
        const fallbackRankedQ1 = rankCandidatesForMarkaz(
          pool1,
          'q1',
          usedRangesInMarkaz,
          usedSpansInMarkaz,
          usedMutsInMarkaz,
          usedGroupsInMarkaz,
          usageStats,
          previousMarkazId,
          rng,
          {
            ...baseRankOpts,
            ...slotSpreadOpts(0),
            allowedRanges: divSegments.q1Ranges,
            preferredRegions: q1ExemptByBoost
              ? new Set<PageRegion>(['start', 'middle', 'end'])
              : new Set<PageRegion>(['start']),
            allowQ1StartRegionFallback: true,
            allowQ1AnyLine: q1ExemptByBoost,
          }
        );
        if (
          fallbackRankedQ1.length > 0 &&
          (rankedQ1.length === 0 ||
            fallbackRankedQ1[0].intraUsed < rankedQ1[0].intraUsed ||
            (fallbackRankedQ1[0].intraUsed === rankedQ1[0].intraUsed &&
              fallbackRankedQ1[0].globalTier < rankedQ1[0].globalTier) ||
            (fallbackRankedQ1[0].intraUsed === 1 &&
              rankedQ1[0].intraUsed === 1 &&
              fallbackRankedQ1[0].isConsecutiveDup < rankedQ1[0].isConsecutiveDup) ||
            (fallbackRankedQ1[0].intraUsed === 1 &&
              rankedQ1[0].intraUsed === 1 &&
              fallbackRankedQ1[0].intraCount < rankedQ1[0].intraCount))
        ) {
          rankedQ1 = fallbackRankedQ1;
        }
      }

      if (rankedQ1.length === 0) {
        throw new Error(
          `NO_VALID_COMBINATION: পারা গ্রুপ ${options.paraGroup} এর জন্য কোনো বৈধ ১ম প্রশ্ন (১০–১২ লাইন, পৃষ্ঠার শুরু লাইন ১–৫, জটিল মুতাশাবিহাতমুক্ত) পাওয়া যায়নি।`
        );
      }

      let paperSurahStarts = 0;
      let q1Cand: RangeCandidate;
      if (boostSlot === 'q1') {
        const boostedQ1 = pickBestSurahStartCandidate(
          rankedQ1,
          'q1',
          usedSurahStartsInMarkaz,
          surahStartGlobalUsage
        );
        if (!boostedQ1) return null;
        q1Cand = boostedQ1.candidate;
      } else {
        const baseQ1Pool = q1ExemptByBoost
          ? rankedQ1.filter((r) => r.candidate.from_ayah > 1)
          : rankedQ1;
        const orderedQ1 = preferNonSurahStartInTier(
          baseQ1Pool.length > 0 ? baseQ1Pool : rankedQ1,
          deferExtraSurahStarts
        );
        q1Cand = orderedQ1[0].candidate;
      }
      if (q1Cand.from_ayah === 1) paperSurahStarts++;

      const remainingForQ2 = new Set<PageRegion>(['middle', 'end']);
      remainingForQ2.delete(q1Cand.metrics.start_region);

      const rankedQ2Raw = rankCandidatesForMarkaz(
        pool2,
        'q2',
        usedRangesInMarkaz,
        usedSpansInMarkaz,
        usedMutsInMarkaz,
        usedGroupsInMarkaz,
        usageStats,
        previousMarkazId,
        rng,
        {
          ...baseRankOpts,
          ...slotSpreadOpts(1),
          allowedRanges: divSegments.q2Ranges,
          preferredRegions: remainingForQ2,
        }
      ).filter(
        (r) =>
          !rangesOverlap(r.candidate, q1Cand) &&
          r.candidate.id !== q1Cand.id &&
          r.candidate.metrics.start_page - q1Cand.metrics.start_page >= 2
      );

      if (rankedQ2Raw.length === 0) {
        if (boostSlot !== 'none') return null;
        throw new Error(
          `NO_VALID_COMBINATION: পারা গ্রুপ ${options.paraGroup} এর জন্য বৈধ ২য় প্রশ্ন (ভেতরে যাচাইকৃত মুতাশাবিহাত, ১০–১২ লাইন, Q1 থেকে >=২ পেইজ ব্যবধান) পাওয়া যায়নি।`
        );
      }

      const hitPaperStartCap = paperSurahStarts >= maxSurahStartsPerPaper;
      const deferQ2Start = deferExtraSurahStarts || hitPaperStartCap;
      const rankedQ2 =
        boostSlot === 'q2'
          ? rankedQ2Raw
          : enforceMaxSurahStartPerPaper(
              preferNonSurahStartInTier(rankedQ2Raw, deferExtraSurahStarts),
              hitPaperStartCap
            );

      let q2Cand: RangeCandidate;
      if (boostSlot === 'q2') {
        const boostedQ2 = pickBestSurahStartCandidate(
          rankedQ2Raw,
          'q2',
          usedSurahStartsInMarkaz,
          surahStartGlobalUsage
        );
        if (!boostedQ2) return null;
        q2Cand = boostedQ2.candidate;
      } else {
        // Blocker #1: Knowing Q1 is `start`, prioritize unused disjoint `middle`/`end`
        // candidates over lower-usage `start` candidates to prevent regions.size === 1
        // saturation while preserving strict least-used rotation inside middle/end.
        const isEligibleRegular = (r: RankedCandidate) =>
          !hitPaperStartCap || r.candidate.from_ayah > 1;
        const hasUnusedMut = (r: RankedCandidate) =>
          pickBestUnusedMutashabihat(
            r.candidate,
            usedMutsInMarkaz,
            usedGroupsInMarkaz,
            new Set(),
            new Set(),
            usageStats,
            previousMarkazId
          ) !== null;

        const q2Top = rankedQ2[0];
        const q2NonStartUnused = rankedQ2.find(
          (r) =>
            r.intraUsed === 0 &&
            r.mutAllIntraUsed === 0 &&
            isEligibleRegular(r) &&
            r.candidate.metrics.start_region !== q1Cand.metrics.start_region &&
            hasUnusedMut(r)
        );
        const q2RankedMatch =
          q2NonStartUnused ??
          rankedQ2.find(
            (r) =>
              isSameOptimalFairnessTier(r, q2Top) &&
              !(deferQ2Start && r.candidate.from_ayah === 1) &&
              r.candidate.metrics.start_region !== q1Cand.metrics.start_region &&
              hasUnusedMut(r)
          ) ??
          rankedQ2.find(
            (r) =>
              r.intraUsed === 0 &&
              r.mutAllIntraUsed === 0 &&
              r.candidate.metrics.start_region !== q1Cand.metrics.start_region &&
              hasUnusedMut(r)
          ) ??
          q2Top;
        q2Cand = q2RankedMatch.candidate;
      }
      if (q2Cand.from_ayah === 1) paperSurahStarts++;

      const q2Mut = pickBestUnusedMutashabihat(
        q2Cand,
        usedMutsInMarkaz,
        usedGroupsInMarkaz,
        new Set(),
        new Set(),
        usageStats,
        previousMarkazId
      );

      const q2ExcludeMuts = new Set<string>(q2Mut ? [q2Mut.id] : []);
      const q2ExcludeGroups = new Set<string>(
        q2Mut ? [canonicalMutashabihatGroupId(q2Mut)] : []
      );

      const remainingForQ3 = new Set<PageRegion>(['start', 'middle', 'end']);
      remainingForQ3.delete(q1Cand.metrics.start_region);
      remainingForQ3.delete(q2Cand.metrics.start_region);

      const rankedQ3Raw = rankCandidatesForMarkaz(
        pool3,
        'q3',
        usedRangesInMarkaz,
        usedSpansInMarkaz,
        usedMutsInMarkaz,
        usedGroupsInMarkaz,
        usageStats,
        previousMarkazId,
        rng,
        {
          ...baseRankOpts,
          ...slotSpreadOpts(2),
          allowedRanges: divSegments.q3Ranges,
          preferredRegions:
            remainingForQ3.size > 0 ? remainingForQ3 : new Set<PageRegion>(['middle', 'end']),
          excludeMutIds: q2ExcludeMuts,
          excludeGroupIds: q2ExcludeGroups,
        }
      ).filter(
        (r) =>
          !rangesOverlap(r.candidate, q1Cand) &&
          !rangesOverlap(r.candidate, q2Cand) &&
          r.candidate.id !== q1Cand.id &&
          r.candidate.id !== q2Cand.id &&
          r.candidate.metrics.start_page - q2Cand.metrics.start_page >= 2
      );

      if (rankedQ3Raw.length === 0) {
        return null;
      }

      const hitPaperStartCapQ3 = paperSurahStarts >= maxSurahStartsPerPaper;
      const deferQ3Start = deferExtraSurahStarts || hitPaperStartCapQ3;
      const rankedQ3 =
        boostSlot === 'q3'
          ? rankedQ3Raw
          : enforceMaxSurahStartPerPaper(
              preferNonSurahStartInTier(rankedQ3Raw, deferExtraSurahStarts),
              hitPaperStartCapQ3
            );

      let q3Cand: RangeCandidate;
      if (boostSlot === 'q3') {
        const boostedQ3 = pickBestSurahStartCandidate(
          rankedQ3Raw,
          'q3',
          usedSurahStartsInMarkaz,
          surahStartGlobalUsage
        );
        if (!boostedQ3) return null;
        q3Cand = boostedQ3.candidate;
      } else {
        // Blocker #1: Guarantee region diversity (and prefer distinct 3rd zone `middle`/`end`)
        // over lower totalCount `start` picks whenever valid disjoint non-start candidates exist.
        // In particular, if both Q1 & Q2 are `start`, avoid regions.size === 1 at all costs.
        const q3Top = rankedQ3[0];
        const q2Diff =
          q2Mut && q2Mut.difficulty >= 4
            ? 'hard'
            : q2Cand.difficulty === 'easy'
              ? 'medium'
              : q2Cand.difficulty;
        const isAllowedStartQ3 = (r: RankedCandidate) =>
          !hitPaperStartCapQ3 || r.candidate.from_ayah > 1;
        const isThirdDistinctZone = (r: RankedCandidate) =>
          r.candidate.metrics.start_region !== q1Cand.metrics.start_region &&
          r.candidate.metrics.start_region !== q2Cand.metrics.start_region;
        const isNonStartZone = (r: RankedCandidate) =>
          r.candidate.metrics.start_region !== q1Cand.metrics.start_region;
        const q1q2BothStart = q1Cand.metrics.start_region === q2Cand.metrics.start_region;
        const isDistinctCombo = (r: RankedCandidate) => {
          const sig = `${q1Cand.id}|${q2Cand.id}|${r.candidate.id}`;
          return (
            !generatedPaperSignatures.has(sig) &&
            !(globalIndex && globalIndex.paperSignatures.has(sig))
          );
        };
        const hasContrastingDifficulty = (r: RankedCandidate) => {
          const rDiff = r.candidate.difficulty === 'easy' ? 'medium' : r.candidate.difficulty;
          return rDiff !== q2Diff;
        };

        const q3CandidateEntry =
          // 1) Best fairness inside unused disjoint 3rd distinct zone + balanced difficulty + unique combo
          rankedQ3.find((r) => {
            if (r.intraUsed !== 0 || r.mutAllIntraUsed !== 0) return false;
            if (!isAllowedStartQ3(r) || (deferQ3Start && r.candidate.from_ayah === 1)) return false;
            if (!isThirdDistinctZone(r) || !isDistinctCombo(r)) return false;
            return hasContrastingDifficulty(r);
          }) ??
          // 2) Best fairness inside unused disjoint 3rd distinct zone (any difficulty) + unique combo
          rankedQ3.find(
            (r) =>
              r.intraUsed === 0 &&
              r.mutAllIntraUsed === 0 &&
              isAllowedStartQ3(r) &&
              isThirdDistinctZone(r) &&
              isDistinctCombo(r)
          ) ??
          // 3) Hard non-start guarantee when Q1 & Q2 are both `start`: pick ANY non-start (even fallback) with contrasting difficulty first
          (q1q2BothStart
            ? rankedQ3.find(
                (r) =>
                  r.isConsecutiveDup === 0 &&
                  isNonStartZone(r) &&
                  isDistinctCombo(r) &&
                  hasContrastingDifficulty(r)
              ) ??
              rankedQ3.find(
                (r) => r.isConsecutiveDup === 0 && isNonStartZone(r) && isDistinctCombo(r)
              ) ??
              rankedQ3.find((r) => isNonStartZone(r) && hasContrastingDifficulty(r)) ??
              rankedQ3.find((r) => isNonStartZone(r))
            : undefined) ??
          // 4) Same optimal fairness tier preference for 2nd distinct zone + contrasting difficulty + unique combo
          rankedQ3.find(
            (r) =>
              isSameOptimalFairnessTier(r, q3Top) &&
              !(deferQ3Start && r.candidate.from_ayah === 1) &&
              isNonStartZone(r) &&
              isDistinctCombo(r) &&
              hasContrastingDifficulty(r)
          ) ??
          // 5) Any unused disjoint non-start candidate (prefer contrasting difficulty)
          rankedQ3.find(
            (r) =>
              r.intraUsed === 0 &&
              r.mutAllIntraUsed === 0 &&
              isAllowedStartQ3(r) &&
              isNonStartZone(r) &&
              isDistinctCombo(r) &&
              hasContrastingDifficulty(r)
          ) ??
          rankedQ3.find(
            (r) =>
              r.intraUsed === 0 &&
              r.mutAllIntraUsed === 0 &&
              isAllowedStartQ3(r) &&
              isNonStartZone(r) &&
              isDistinctCombo(r)
          ) ??
          // 6) Fallback pass: STILL enforce distinctRegions >= 2, no consecutive dup, unique combo, & difficulty contrast!
          rankedQ3.find(
            (r) =>
              r.isConsecutiveDup === 0 &&
              isNonStartZone(r) &&
              isDistinctCombo(r) &&
              hasContrastingDifficulty(r)
          ) ??
          rankedQ3.find((r) => r.isConsecutiveDup === 0 && isDistinctCombo(r)) ??
          rankedQ3.find((r) => isNonStartZone(r) && isDistinctCombo(r)) ??
          q3Top;
        q3Cand = q3CandidateEntry.candidate;
      }

      const q3Mut = pickBestUnusedMutashabihat(
        q3Cand,
        usedMutsInMarkaz,
        usedGroupsInMarkaz,
        q2ExcludeMuts,
        q2ExcludeGroups,
        usageStats,
        previousMarkazId
      );

      const q1Item = toSelectedItem('Q1_EASY', q1Cand, null);
      const q2Item = toSelectedItem('Q2_MUTASHABIHAT', q2Cand, q2Mut);
      const q3Item = toSelectedItem('Q3_BALANCED', q3Cand, q3Mut);
      const regionsUsed = Array.from(
        new Set<PageRegion>([q1Item.start_region, q2Item.start_region, q3Item.start_region])
      );

      const historyRecords: QuestionHistoryRecord[] = [q1Item, q2Item, q3Item].map((q, qIdx) => ({
        id: `${examDate}_${markazId}_s${setIdx + 1}_q${qIdx + 1}_${q.surah_number}_${q.from_ayah}_${q.to_ayah}${
          options.batchId ? `_${options.batchId}` : ''
        }`,
        exam_date: examDate,
        decade_mode: baseDecadeMode,
        resolved_decade: q.decade,
        marhala: resolvedMarhala,
        para_group: options.paraGroupLabel || options.paraGroup,
        exam_center_code: markazId,
        exam_center_name: options.markazName,
        markaz: options.markazZone,
        role: q.role,
        surah_number: q.surah_number,
        from_ayah: q.from_ayah,
        to_ayah: q.to_ayah,
        start_page: q.online_page,
        end_page: q.end_online_page,
        start_print_page: q.print_page,
        end_print_page: q.end_print_page,
        start_line: q.start_line,
        end_line: q.end_line,
        line_count: q.line_count,
        start_region: q.start_region,
        mutashabihat_ids: q.mutashabihat.map((m) => m.id),
        difficulty: q.difficulty,
        ...(options.batchId ? { batch_id: options.batchId } : {}),
      }));

      const selected: SelectedExamPaper = {
        decade_mode: baseDecadeMode,
        division: divisionKey,
        questions: [q1Item, q2Item, q3Item],
        region_diversity_count: regionsUsed.length,
        regions_used: regionsUsed,
        difficulty_profile: [q1Item.difficulty, q2Item.difficulty, q3Item.difficulty],
        verification_policy: verificationPolicy,
        warnings: [],
        history_records: historyRecords,
      };

      const shiftedCount = [q1Cand, q2Cand, q3Cand].filter(
        (c) => classifyGlobalSpanRelation(c, globalIndex) === 'shifted_1_2'
      ).length;

      const audit = auditMarkazPaper(
        selected,
        usageStats,
        usedRangesInMarkaz,
        usedMutsInMarkaz,
        bestAttempts,
        {
          division: divisionKey,
          segmentsMap,
          pageFirstAyahLines,
          usedSpansInMarkazBefore: usedSpansInMarkaz,
          usedGroupsInMarkazBefore: usedGroupsInMarkaz,
          allowQ1StartRegionFallback: true,
          globalIndex,
          currentMarkazId: markazId,
          shiftedVariantCount: shiftedCount,
        }
      );
      selected.warnings = [...audit.hardErrors, ...audit.softWarnings];

      const usageRef: UsageItemRef = {
        rangeKeys: [q1Cand.id, q2Cand.id, q3Cand.id],
        mutashabihatIds: audit.chosenMutashabihatIds,
      };

      return {
        setIndex: setIdx,
        selected,
        audit,
        seedUsed: attemptSeed,
        usageRef,
      };
    };

    let bestResult: MarkazGeneratedPaper | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const attemptSeed = (markazSeed + setIdx * 131 + (attempt - 1) * 997) >>> 0;
      let candidatePaper: MarkazGeneratedPaper | null = null;

      // Soft Quota Step: when this markaz still wants a surah start, pick the least-used
      // eligible slot across Q1 -> Q2 -> Q3 (never overriding hard rules; backtrack cleanly on failure).
      if (wantsSurahStartOnSet) {
        const probeRng = createSeededRng(attemptSeed);
        const probeQ1 = rankCandidatesForMarkaz(
          pool1,
          'q1',
          usedRangesInMarkaz,
          usedSpansInMarkaz,
          usedMutsInMarkaz,
          usedGroupsInMarkaz,
          usageStats,
          previousMarkazId,
          probeRng,
          {
            allowedRanges: divSegments.q1Ranges,
            pageFirstAyahLines,
            preferredRegions: new Set<PageRegion>(['start']),
            allowQ1StartRegionFallback: false,
          }
        );
        const probeQ2 = rankCandidatesForMarkaz(
          pool2,
          'q2',
          usedRangesInMarkaz,
          usedSpansInMarkaz,
          usedMutsInMarkaz,
          usedGroupsInMarkaz,
          usageStats,
          previousMarkazId,
          probeRng,
          { allowedRanges: divSegments.q2Ranges }
        );
        const probeQ3 = rankCandidatesForMarkaz(
          pool3,
          'q3',
          usedRangesInMarkaz,
          usedSpansInMarkaz,
          usedMutsInMarkaz,
          usedGroupsInMarkaz,
          usageStats,
          previousMarkazId,
          probeRng,
          { allowedRanges: divSegments.q3Ranges }
        );

        const slotOptions: Array<{ slot: 'q1' | 'q2' | 'q3'; entry: RankedCandidate }> = [];
        const b1 = pickBestSurahStartCandidate(
          probeQ1,
          'q1',
          usedSurahStartsInMarkaz,
          surahStartGlobalUsage
        );
        if (b1) slotOptions.push({ slot: 'q1', entry: b1 });
        const b2 = pickBestSurahStartCandidate(
          probeQ2,
          'q2',
          usedSurahStartsInMarkaz,
          surahStartGlobalUsage
        );
        if (b2) slotOptions.push({ slot: 'q2', entry: b2 });
        const b3 = pickBestSurahStartCandidate(
          probeQ3,
          'q3',
          usedSurahStartsInMarkaz,
          surahStartGlobalUsage
        );
        if (b3) slotOptions.push({ slot: 'q3', entry: b3 });

        slotOptions.sort((a, b) => compareSurahStartFairness(a, b, surahStartGlobalUsage));

        for (const opt of slotOptions) {
          const boosted = assemblePaper(attemptSeed, attempt, opt.slot, true);
          if (boosted && boosted.audit.status !== 'red') {
            candidatePaper = boosted;
            break;
          }
          surahStartBacktrackCount++;
        }
      }

      if (!candidatePaper) {
        const deferSurahStarts = usedSurahStartsInMarkaz.size >= effectiveTargetMax;
        candidatePaper = assemblePaper(attemptSeed, attempt, 'none', deferSurahStarts);
      }

      if (!candidatePaper) {
        if (attempt < maxAttempts) continue;
        throw new Error(
          `NO_VALID_COMBINATION: পারা গ্রুপ ${options.paraGroup} এর জন্য বৈধ ৩য় প্রশ্ন (ভিন্ন মুতাশাবিহাত গ্রুপ, ১০–১২ লাইন, Q2 থেকে >=২ পেইজ ব্যবধান) পাওয়া যায়নি।`
        );
      }

      if (
        !bestResult ||
        (bestResult.audit.status === 'red' && candidatePaper.audit.status !== 'red') ||
        (bestResult.audit.status === 'yellow' && candidatePaper.audit.status === 'green')
      ) {
        bestResult = candidatePaper;
      }

      if (candidatePaper.audit.status !== 'red') {
        break;
      }
    }

    if (bestResult) {
      generatedPapers.push(bestResult);
      const nextLastSet = new Set<string>();
      // Lock Tier 1 uniqueness immediately inside this Markaz run
      for (const rKey of bestResult.usageRef.rangeKeys) {
        usedRangesInMarkaz.add(rKey);
        nextLastSet.add(rKey);
        intraRangeCounts.set(rKey, (intraRangeCounts.get(rKey) ?? 0) + 1);
        lastUsedSetIdxMap.set(rKey, setIdx);
      }
      lastPaperRangeSet = nextLastSet;
      generatedPaperSignatures.add(
        buildPaperSignatureFromQuestions(bestResult.selected.questions)
      );
      bestResult.selected.questions.forEach((q, sIdx) => {
        usedSpansInMarkaz.push({
          surah_number: q.surah_number,
          from_ayah: q.from_ayah,
          to_ayah: q.to_ayah,
        });
        if (q.from_ayah === 1) {
          usedSurahStartsInMarkaz.add(q.surah_number);
        }
        if (sIdx < 3) {
          slotUsedPages[sIdx].push(q.online_page);
          const pp = q.print_page ?? q.online_page + 1;
          const pInfo =
            getHafeziParaPage(pp) ?? getHafeziParaPageFromOnline(q.online_page);
          if (pInfo) {
            slotParaUsage[sIdx].set(pInfo.para, (slotParaUsage[sIdx].get(pInfo.para) ?? 0) + 1);
          }
        }
      });
      for (const mId of bestResult.usageRef.mutashabihatIds) {
        usedMutsInMarkaz.add(mId);
      }
      for (const gId of bestResult.audit.chosenCanonicalGroupIds) {
        usedGroupsInMarkaz.add(gId);
      }
    }
  };

  const finalize = (): MarkazGenerationResult => {
  // Anti-cluster ordering across the batch before returning (pure; never mutates content or audit verdicts)
  const orderedPapers = orderPapersAntiCluster(
    generatedPapers,
    (p): AntiClusterPaperMeta => ({
      slots: p.selected.questions.map((q) => {
        const pp = q.print_page ?? q.online_page + 1;
        const pInfo = getHafeziParaPage(pp) ?? getHafeziParaPageFromOnline(q.online_page);
        return {
          printPage: pp,
          onlinePage: q.online_page,
          para: pInfo?.para ?? 0,
          surah: q.surah_number,
          fromAyah: q.from_ayah,
        };
      }),
      difficultyPair: `${p.selected.questions[1].difficulty}+${p.selected.questions[2].difficulty}`,
      hasSurahStart: p.selected.questions.some((q) => q.from_ayah === 1),
    }),
    (markazSeed ^ 0x9e3779b9) >>> 0
  ).map((p, idx) => ({ ...p, setIndex: idx }));

  const slotParaCoverage: [string, string, string] = [
    `${slotParaUsage[0].size}/${Math.max(1, slotEligParas[0].size)}`,
    `${slotParaUsage[1].size}/${Math.max(1, slotEligParas[1].size)}`,
    `${slotParaUsage[2].size}/${Math.max(1, slotEligParas[2].size)}`,
  ];
  const spreadMetrics = computeOrderSpreadMetrics(
    orderedPapers.map((p) => ({
      slots: p.selected.questions.map((q) => {
        const pp = q.print_page ?? q.online_page + 1;
        const pInfo = getHafeziParaPage(pp) ?? getHafeziParaPageFromOnline(q.online_page);
        return {
          printPage: pp,
          onlinePage: q.online_page,
          para: pInfo?.para ?? 0,
          surah: q.surah_number,
          fromAyah: q.from_ayah,
        };
      }),
      hasSurahStart: p.selected.questions.some((q) => q.from_ayah === 1),
    }))
  );

  // Build Surah-Start telemetry directly from final generated papers
  const selectedRefs: string[] = [];
  const distinctSelectedSurahs = new Set<number>();
  for (const p of orderedPapers) {
    p.selected.questions.forEach((q, qIdx) => {
      if (q.from_ayah === 1) {
        distinctSelectedSurahs.add(q.surah_number);
        selectedRefs.push(
          `${q.surah_number}:${q.from_ayah}-${q.to_ayah} (p${q.online_page}, Q${qIdx + 1})`
        );
      }
    });
  }
  const actualSurahStarts = distinctSelectedSurahs.size;
  let shortReason: string | undefined;
  if (actualSurahStarts < effectiveTargetMin) {
    if (surahStartPoolAvailable === 0) {
      shortReason =
        'এই মারহালার যাচাইকৃত পুলে Policy v2.2 অনুযায়ী কোনো বৈধ সূরা-শুরুর (আয়াত ১) প্রশ্ন পাওয়া যায়নি।';
    } else if (surahStartPoolAvailable < effectiveTargetMin) {
      shortReason = `এই মারহালার যাচাইকৃত পুলে Policy v2.2 অনুযায়ী কেবল ${surahStartPoolAvailable}টি বৈধ সূরা-শুরুর (আয়াত ১) প্রশ্ন রয়েছে (লক্ষ্য: ${effectiveTargetMin}–${effectiveTargetMax}টি)।`;
    } else if (surahStartBacktrackCount > 0) {
      shortReason =
        'কঠোর Policy v2.2 নিয়ম (ধারাবাহিকতা, ন্যূনতম ২ পেইজ ব্যবধান ও মুতাশাবিহাত গ্রুপ স্বাতন্ত্র্য) রক্ষার্থে অতিরিক্ত সূরা-শুরু বাদ দিয়ে নিরাপদ প্রশ্ন নেওয়া হয়েছে।';
    } else {
      shortReason = `ব্যবহৃত স্লট ও মারকাযের সেট-সংখ্যার কারণে ${actualSurahStarts}টি সূরা-শুরুর প্রশ্ন অন্তর্ভুক্ত হয়েছে (লক্ষ্য: ${effectiveTargetMin}–${effectiveTargetMax}টি)।`;
    }
  }
  const surahStartStats: SurahStartStats = {
    targetMin: effectiveTargetMin,
    targetMax: effectiveTargetMax,
    actual: actualSurahStarts,
    poolAvailable: surahStartPoolAvailable,
    selectedRefs,
    ...(shortReason ? { shortReason } : {}),
  };

  const nextUsageStatsPreview = incrementUsageStats(
    usageStats,
    markazId,
    orderedPapers.map((p) => p.usageRef)
  );
  const auditScorecard: MarkazAuditScorecard = {
    ...buildScorecard(orderedPapers, usageStats, globalIndex),
    surahStartStats,
    slotParaCoverage,
    consecutiveAdjacentPairs: spreadMetrics.consecutiveAdjacentPairs,
    sequential3Runs: spreadMetrics.sequential3Runs,
    minConsecutiveSlotGap: spreadMetrics.minConsecutiveSlotGap,
    medianConsecutiveSlotGap: spreadMetrics.medianConsecutiveSlotGap,
    slotTargetGaps,
  };

  return {
    papers: orderedPapers,
    auditScorecard,
    nextUsageStatsPreview,
    markazSeed,
    surahStartStats,
  };
  };

  return { safeSetCount, runStep, finalize };
}

export function generateMarkazBatch(
  context: PolicyEngineContext,
  options: MarkazGenerationOptions,
  usageStats: QuestionUsageStats = emptyUsageStats()
): MarkazGenerationResult {
  const runner = createMarkazBatchRunner(context, options, usageStats);
  for (let setIdx = 0; setIdx < runner.safeSetCount; setIdx++) {
    runner.runStep(setIdx);
  }
  return runner.finalize();
}

/**
 * Non-blocking async variant of `generateMarkazBatch` that yields back to the browser
 * event loop every `yieldEvery` sets (default 2) so dropdowns, animations, and progress
 * counters stay responsive during 25–100 set generation. Output is byte-for-byte identical.
 */
export async function generateMarkazBatchAsync(
  context: PolicyEngineContext,
  options: MarkazGenerationOptions,
  usageStats: QuestionUsageStats = emptyUsageStats(),
  callbacks?: {
    onProgress?: (done: number, total: number) => void;
    yieldEvery?: number;
  }
): Promise<MarkazGenerationResult> {
  const runner = createMarkazBatchRunner(context, options, usageStats);
  const yieldEvery = Math.max(1, callbacks?.yieldEvery ?? 2);
  for (let setIdx = 0; setIdx < runner.safeSetCount; setIdx++) {
    runner.runStep(setIdx);
    const done = setIdx + 1;
    callbacks?.onProgress?.(done, runner.safeSetCount);
    if (done < runner.safeSetCount && done % yieldEvery === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  return runner.finalize();
}
