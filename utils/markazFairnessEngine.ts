/**
 * 100% Deterministic (Zero AI / Zero LLM API) Markaz-Wise Question Generator,
 * Two-Tier Anti-Repetition Engine, and Rule-Based Audit Classifier.
 *
 * - Tier 1: Hard Intra-Markaz uniqueness (zero duplicate rangeKey / mutashabihatId per run).
 * - Tier 2: Global fairness tracker (lowest totalCount first, exclude immediately preceding
 *   Markaz when alternatives exist, deterministic FNV-1a seeded tie-breaker per markazCode).
 * - Policy v1.0 hard checks + 3-attempt auto-regeneration for red papers.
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
  type PolicyEngineContext,
  type RangeCandidate,
  type SelectedExamPaper,
  type SelectedQuestionItem,
} from './questionSelectionEngine';
import { getVerifiedPageRecord } from './mushafDataStore';
import {
  emptyUsageStats,
  getTopReusedRanges,
  incrementUsageStats,
  type QuestionUsageStats,
  type ReusedRangeSummary,
  type UsageItemRef,
} from './questionUsageStatsStore';

export type AuditStatus = 'green' | 'yellow' | 'red';

export interface MarkazPaperAudit {
  status: AuditStatus;
  hardErrors: string[];
  softWarnings: string[];
  attempts: number;
  distinctRegions: number;
  chosenMutashabihatIds: string[];
  maxGlobalReuse: number;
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
}

export type MarkazParaGroup = DecadeMode | 'p20_12' | 'p20_23' | 'p20_13';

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
}

export interface MarkazGenerationResult {
  papers: MarkazGeneratedPaper[];
  auditScorecard: MarkazAuditScorecard;
  nextUsageStatsPreview: QuestionUsageStats;
  markazSeed: number;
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

function rangesOverlap(a: RangeCandidate, b: RangeCandidate): boolean {
  if (a.surah_number !== b.surah_number) return false;
  return a.from_ayah <= b.to_ayah && b.from_ayah <= a.to_ayah;
}

function pickBestUnusedMutashabihat(
  candidate: RangeCandidate,
  usedInMarkaz: Set<string>,
  excludeIds: Set<string>,
  usageStats: QuestionUsageStats,
  previousMarkazId?: string
): MutashabihatEntry | null {
  const verifiedStrict = candidate.middleMutashabihat.filter(
    (m) =>
      m.primary_ayah > candidate.from_ayah &&
      m.primary_ayah < candidate.to_ayah &&
      !excludeIds.has(m.id)
  );
  if (verifiedStrict.length === 0) return null;

  const sorted = [...verifiedStrict].sort((a, b) => {
    const aIntra = usedInMarkaz.has(a.id) ? 1 : 0;
    const bIntra = usedInMarkaz.has(b.id) ? 1 : 0;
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
  mutAllIntraUsed: number;
  fromPrevMarkaz: number;
  globalRangeCount: number;
  globalMutCount: number;
}

function rankCandidatesForMarkaz(
  pool: RangeCandidate[],
  role: 'q1' | 'q2' | 'q3',
  usedRangesInMarkaz: Set<string>,
  usedMutsInMarkaz: Set<string>,
  usageStats: QuestionUsageStats,
  previousMarkazId: string | undefined,
  rng: () => number,
  preferredRegions?: Set<PageRegion>,
  excludeMutIds?: Set<string>
): RankedCandidate[] {
  const ranked: RankedCandidate[] = [];

  for (const c of pool) {
    // Hard Policy v1.0 length check: strictly 10-12 Mushaf lines
    if (c.metrics.line_count < 10 || c.metrics.line_count > 12) continue;

    if (role === 'q1') {
      if (c.hasComplexMutashabihat) continue;
    } else {
      // Must have verified in-decade Mutashabihat strictly inside range
      const validMiddle = c.middleMutashabihat.filter(
        (m) =>
          m.primary_ayah > c.from_ayah &&
          m.primary_ayah < c.to_ayah &&
          !(excludeMutIds && excludeMutIds.has(m.id))
      );
      if (validMiddle.length === 0) continue;
    }

    const rStat = usageStats.ranges[c.id];
    const intraUsed = usedRangesInMarkaz.has(c.id) ? 1 : 0;
    const fromPrevMarkaz =
      previousMarkazId && rStat && rStat.totalCount > 0 && rStat.lastMarkazId === previousMarkazId
        ? 1
        : 0;
    const globalRangeCount = rStat?.totalCount ?? 0;
    const globalMutCount = role === 'q1' ? 0 : getCandidateGlobalMutCount(c, usageStats);
    const mutAllIntraUsed =
      role === 'q1'
        ? 0
        : c.middleMutashabihat.some(
              (m) =>
                m.primary_ayah > c.from_ayah &&
                m.primary_ayah < c.to_ayah &&
                !usedMutsInMarkaz.has(m.id) &&
                !(excludeMutIds && excludeMutIds.has(m.id))
            )
          ? 0
          : 1;

    ranked.push({
      candidate: c,
      tie: rng(),
      intraUsed,
      mutAllIntraUsed,
      fromPrevMarkaz,
      globalRangeCount,
      globalMutCount,
    });
  }

  ranked.sort((a, b) => {
    // Tier 1: Intra-Markaz Hard Uniqueness (strictly reject duplicates when unused exist)
    if (a.intraUsed !== b.intraUsed) return a.intraUsed - b.intraUsed;
    if (role !== 'q1' && a.mutAllIntraUsed !== b.mutAllIntraUsed) {
      return a.mutAllIntraUsed - b.mutAllIntraUsed;
    }

    // Tier 2a: Exclude immediately preceding Markaz when alternatives exist
    if (a.fromPrevMarkaz !== b.fromPrevMarkaz) return a.fromPrevMarkaz - b.fromPrevMarkaz;

    // Tier 2b: Lowest global totalCount first (fairness across all Markazs)
    if (a.globalRangeCount !== b.globalRangeCount) {
      return a.globalRangeCount - b.globalRangeCount;
    }
    if (role !== 'q1' && a.globalMutCount !== b.globalMutCount) {
      return a.globalMutCount - b.globalMutCount;
    }

    // Optional soft preference for Q1 having zero in-decade mutashabihat
    if (role === 'q1') {
      const aHasInDec = a.candidate.inDecadeMutashabihat.length > 0 ? 1 : 0;
      const bHasInDec = b.candidate.inDecadeMutashabihat.length > 0 ? 1 : 0;
      if (aHasInDec !== bHasInDec) return aHasInDec - bHasInDec;
    }

    // Region diversity preference when choosing Q2/Q3
    if (preferredRegions && preferredRegions.size > 0) {
      const aPref = preferredRegions.has(a.candidate.metrics.start_region) ? 0 : 1;
      const bPref = preferredRegions.has(b.candidate.metrics.start_region) ? 0 : 1;
      if (aPref !== bPref) return aPref - bPref;
    }

    // Tier 2c: Deterministic seeded tie-breaker per markazCode
    return a.tie - b.tie;
  });

  return ranked;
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
 * Pure Policy v1.0 Audit Classifier (Zero AI):
 * Classifies a generated paper into 'green', 'yellow', or 'red'.
 */
export function auditMarkazPaper(
  selected: SelectedExamPaper,
  usageStats: QuestionUsageStats,
  usedRangesInMarkazBefore: Set<string>,
  usedMutsInMarkazBefore: Set<string>,
  attempts: number
): MarkazPaperAudit {
  const hardErrors: string[] = [];
  const softWarnings: string[] = [];

  const [q1, q2, q3] = selected.questions;
  const allQs = [q1, q2, q3];

  // Hard check 1: Length strictly 10-12 Mushaf lines
  allQs.forEach((q, idx) => {
    if (q.line_count < 10 || q.line_count > 12) {
      hardErrors.push(`প্রশ্ন ${idx + 1}: লাইন সংখ্যা ${q.line_count} (অবশ্যই ১০–১২ লাইন হতে হবে)।`);
    }
  });

  // Hard check 2: Q1 = easy (no Mutashabihat attached)
  if (q1.difficulty !== 'easy' || q1.mutashabihat.length > 0) {
    hardErrors.push('প্রশ্ন ১ অবশ্যই সহজ (জটিল মুতাশাবিহাতমুক্ত) হতে হবে।');
  }

  // Hard check 3: Q2 & Q3 strictly interior Mutashabihat & distinct IDs
  const q2MutIds = q2.mutashabihat
    .filter((m) => m.primary_ayah > q2.from_ayah && m.primary_ayah < q2.to_ayah)
    .map((m) => m.id);
  const q3MutIds = q3.mutashabihat
    .filter((m) => m.primary_ayah > q3.from_ayah && m.primary_ayah < q3.to_ayah)
    .map((m) => m.id);

  if (q2MutIds.length === 0) {
    hardErrors.push('প্রশ্ন ২-এ রেঞ্জের ভেতরে যাচাইকৃত মুতাশাবিহাত নেই।');
  }
  if (q3MutIds.length === 0) {
    hardErrors.push('প্রশ্ন ৩-এ রেঞ্জের ভেতরে যাচাইকৃত মুতাশাবিহাত নেই।');
  }

  const sharedMut = q2MutIds.filter((id) => q3MutIds.includes(id));
  if (sharedMut.length > 0) {
    hardErrors.push(`প্রশ্ন ২ ও ৩-এ একই মুতাশাবিহাত ID ব্যবহৃত হয়েছে (${sharedMut.join(', ')})।`);
  }

  // Hard check 4: Distinct ranges inside the paper & region diversity
  const qRanges = allQs.map((q) => `${q.surah_number}:${q.from_ayah}-${q.to_ayah}`);
  if (new Set(qRanges).size < 3) {
    hardErrors.push('একই প্রশ্নপত্রে একই আয়াত রেঞ্জ পুনরাবৃত্ত হয়েছে।');
  }

  const regions = new Set(allQs.map((q) => q.start_region));
  if (regions.size === 1) {
    hardErrors.push('একই প্রশ্নপত্রে তিনটি প্রশ্নই পৃষ্ঠার একই অংশ থেকে শুরু হয়েছে।');
  } else if (regions.size === 2) {
    softWarnings.push('শুরুর পৃষ্ঠা-অংশ ৩টির মধ্যে ২টি ভিন্ন (আদর্শ ৩টি ভিন্ন অংশ)।');
  }

  // Soft check 1: Same difficulty tier for Q2 & Q3
  if (q2.difficulty === q3.difficulty) {
    softWarnings.push(`প্রশ্ন ২ ও ৩ একই কঠিনতার স্তরে (${q2.difficulty}) পড়েছে।`);
  }

  // Soft check 2: Intra-Markaz duplicate warning (should never happen unless pool exhausted)
  const dupRange = qRanges.filter((r) => usedRangesInMarkazBefore.has(r));
  if (dupRange.length > 0) {
    hardErrors.push(`একই মারকাযে ডুপ্লিকেট রেঞ্জ ব্যবহৃত হয়েছে: ${dupRange.join(', ')}।`);
  }
  const chosenMutIds = Array.from(new Set([...q2MutIds, ...q3MutIds]));
  const dupMuts = chosenMutIds.filter((id) => usedMutsInMarkazBefore.has(id));
  if (dupMuts.length > 0) {
    softWarnings.push(`একই মারকাযে মুতাশাবিহাত পুনরায় ব্যবহৃত হয়েছে: ${dupMuts.join(', ')}।`);
  }

  // Soft check 3: Global reuse threshold
  let maxGlobalReuse = 0;
  for (const rKey of qRanges) {
    const cnt = usageStats.ranges[rKey]?.totalCount ?? 0;
    if (cnt > maxGlobalReuse) maxGlobalReuse = cnt;
  }
  if (maxGlobalReuse >= 2) {
    softWarnings.push(`বৈশ্বিকভাবে বেশি ব্যবহৃত রেঞ্জ (পূর্বে ${maxGlobalReuse} বার)।`);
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
    maxGlobalReuse,
  };
}

function buildScorecard(
  papers: MarkazGeneratedPaper[],
  usageStats: QuestionUsageStats
): MarkazAuditScorecard {
  const totalSets = papers.length;
  const seenRanges = new Set<string>();
  const seenMuts = new Set<string>();
  let intraMarkazDuplicates = 0;
  let intraMarkazMutDuplicates = 0;
  let greenCount = 0;
  let yellowCount = 0;
  let redCount = 0;

  const regionDistribution: Record<PageRegion, number> = { start: 0, middle: 0, end: 0 };
  const difficultyBalance: Record<DifficultyLevel, number> = { easy: 0, medium: 0, hard: 0 };

  for (const item of papers) {
    if (item.audit.status === 'green') greenCount++;
    else if (item.audit.status === 'yellow') yellowCount++;
    else redCount++;

    for (const q of item.selected.questions) {
      const rKey = `${q.surah_number}:${q.from_ayah}-${q.to_ayah}`;
      if (seenRanges.has(rKey)) intraMarkazDuplicates++;
      else seenRanges.add(rKey);

      regionDistribution[q.start_region] = (regionDistribution[q.start_region] ?? 0) + 1;
      difficultyBalance[q.difficulty] = (difficultyBalance[q.difficulty] ?? 0) + 1;
    }

    for (const mId of item.audit.chosenMutashabihatIds) {
      if (seenMuts.has(mId)) intraMarkazMutDuplicates++;
      else seenMuts.add(mId);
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
    topReusedRanges: getTopReusedRanges(usageStats, 5),
  };
}

/**
 * Generates a Markaz-focused batch (1..100 sets, default 50-60) with:
 * - Zero AI / Zero Math.random()
 * - Tier 1 hard intra-Markaz uniqueness
 * - Tier 2 global fairness via questionUsageStats
 * - Automatic 3-attempt regeneration for any 'red' audit result
 * - Does NOT persist usageStats (caller persists nextUsageStatsPreview ONLY on explicit approval & save)
 */
export function generateMarkazBatch(
  context: PolicyEngineContext,
  options: MarkazGenerationOptions,
  usageStats: QuestionUsageStats = emptyUsageStats()
): MarkazGenerationResult {
  const safeSetCount = Math.min(100, Math.max(1, Math.floor(options.setCount)));
  const maxAttempts = Math.min(5, Math.max(1, options.maxRegenerateAttempts ?? 3));
  const markazId = (options.markazCode || options.markazName || 'markaz').trim();
  const markazSeed = createStringSeed(`${markazId}|${options.paraGroup}`);
  const previousMarkazId = options.previousMarkazId ?? usageStats.lastMarkazId;
  const verificationPolicy: VerificationPolicy = options.verificationPolicy ?? 'verified_only';
  const baseDecadeMode = toBaseDecadeMode(options.paraGroup);
  const resolvedMarhala = options.marhala || getDefaultMarhalaForMode(options.paraGroup);
  const examDate = options.examDate || new Date().toISOString().slice(0, 10);

  const usedRangesInMarkaz = new Set<string>();
  const usedMutsInMarkaz = new Set<string>();
  const generatedPapers: MarkazGeneratedPaper[] = [];

  for (let setIdx = 0; setIdx < safeSetCount; setIdx++) {
    const [d1, d2, d3] = getDecadesForModeAndSet(options.paraGroup, setIdx);
    const pool1 = context.candidatesByDecade.get(d1) || [];
    const pool2 = context.candidatesByDecade.get(d2) || [];
    const pool3 = context.candidatesByDecade.get(d3) || [];

    let bestResult: MarkazGeneratedPaper | null = null;
    let bestAttempts = 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      bestAttempts = attempt;
      const attemptSeed = (markazSeed + setIdx * 131 + (attempt - 1) * 997) >>> 0;
      const rng = createSeededRng(attemptSeed);

      // Rotate desired starting region for Q1 deterministically across the batch
      const targetRegionOrder: PageRegion[] = ['start', 'middle', 'end'];
      const preferredQ1Region = targetRegionOrder[(setIdx + attempt - 1) % 3];

      const rankedQ1 = rankCandidatesForMarkaz(
        pool1,
        'q1',
        usedRangesInMarkaz,
        usedMutsInMarkaz,
        usageStats,
        previousMarkazId,
        rng,
        new Set<PageRegion>([preferredQ1Region])
      );

      if (rankedQ1.length === 0) {
        throw new Error(
          `NO_VALID_COMBINATION: পারা গ্রুপ ${options.paraGroup} এর জন্য কোনো বৈধ ১ম প্রশ্ন (১০–১২ লাইন, জটিল মুতাশাবিহাতমুক্ত) পাওয়া যায়নি।`
        );
      }

      const q1Cand = rankedQ1[0].candidate;
      const remainingForQ2 = new Set<PageRegion>(['start', 'middle', 'end']);
      remainingForQ2.delete(q1Cand.metrics.start_region);

      const rankedQ2 = rankCandidatesForMarkaz(
        pool2,
        'q2',
        usedRangesInMarkaz,
        usedMutsInMarkaz,
        usageStats,
        previousMarkazId,
        rng,
        remainingForQ2
      ).filter((r) => !rangesOverlap(r.candidate, q1Cand) && r.candidate.id !== q1Cand.id);

      if (rankedQ2.length === 0) {
        throw new Error(
          `NO_VALID_COMBINATION: পারা গ্রুপ ${options.paraGroup} এর জন্য বৈধ ২য় প্রশ্ন (ভেতরে যাচাইকৃত মুতাশাবিহাত, ১০–১২ লাইন) পাওয়া যায়নি।`
        );
      }

      // Prefer a Q2 candidate that actually has a non-conflicting unused Mutashabihat AND distinct region
      const q2RankedMatch =
        rankedQ2.find(
          (r) =>
            r.candidate.metrics.start_region !== q1Cand.metrics.start_region &&
            pickBestUnusedMutashabihat(
              r.candidate,
              usedMutsInMarkaz,
              new Set(),
              usageStats,
              previousMarkazId
            ) !== null
        ) ?? rankedQ2[0];
      const q2Cand = q2RankedMatch.candidate;
      const q2Mut = pickBestUnusedMutashabihat(
        q2Cand,
        usedMutsInMarkaz,
        new Set(),
        usageStats,
        previousMarkazId
      );

      const q2ExcludeMuts = new Set<string>(q2Mut ? [q2Mut.id] : []);
      const remainingForQ3 = new Set<PageRegion>(['start', 'middle', 'end']);
      remainingForQ3.delete(q1Cand.metrics.start_region);
      remainingForQ3.delete(q2Cand.metrics.start_region);

      const rankedQ3 = rankCandidatesForMarkaz(
        pool3,
        'q3',
        usedRangesInMarkaz,
        usedMutsInMarkaz,
        usageStats,
        previousMarkazId,
        rng,
        remainingForQ3.size > 0 ? remainingForQ3 : new Set<PageRegion>(['start', 'middle', 'end']),
        q2ExcludeMuts
      ).filter(
        (r) =>
          !rangesOverlap(r.candidate, q1Cand) &&
          !rangesOverlap(r.candidate, q2Cand) &&
          r.candidate.id !== q1Cand.id &&
          r.candidate.id !== q2Cand.id
      );

      if (rankedQ3.length === 0) {
        if (attempt < maxAttempts) continue;
        throw new Error(
          `NO_VALID_COMBINATION: পারা গ্রুপ ${options.paraGroup} এর জন্য বৈধ ৩য় প্রশ্ন (ভিন্ন মুতাশাবিহাত, ১০–১২ লাইন) পাওয়া যায়নি।`
        );
      }

      // Strongly prefer Q3 with a third distinct start region AND opposite difficulty tier from Q2
      const q2Diff =
        q2Mut && q2Mut.difficulty >= 4
          ? 'hard'
          : q2Cand.difficulty === 'easy'
            ? 'medium'
            : q2Cand.difficulty;
      const q3CandidateEntry =
        rankedQ3.find((r) => {
          const rDiff = r.candidate.difficulty === 'easy' ? 'medium' : r.candidate.difficulty;
          return (
            r.intraUsed === 0 &&
            r.candidate.metrics.start_region !== q1Cand.metrics.start_region &&
            r.candidate.metrics.start_region !== q2Cand.metrics.start_region &&
            rDiff !== q2Diff
          );
        }) ??
        rankedQ3.find(
          (r) =>
            r.intraUsed === 0 &&
            r.candidate.metrics.start_region !== q1Cand.metrics.start_region &&
            r.candidate.metrics.start_region !== q2Cand.metrics.start_region
        ) ??
        rankedQ3.find(
          (r) =>
            r.intraUsed === 0 &&
            (r.candidate.metrics.start_region !== q1Cand.metrics.start_region ||
              r.candidate.metrics.start_region !== q2Cand.metrics.start_region)
        ) ??
        rankedQ3[0];

      const q3Cand = q3CandidateEntry.candidate;
      const q3Mut = pickBestUnusedMutashabihat(
        q3Cand,
        usedMutsInMarkaz,
        q2ExcludeMuts,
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
        questions: [q1Item, q2Item, q3Item],
        region_diversity_count: regionsUsed.length,
        regions_used: regionsUsed,
        difficulty_profile: [q1Item.difficulty, q2Item.difficulty, q3Item.difficulty],
        verification_policy: verificationPolicy,
        warnings: [],
        history_records: historyRecords,
      };

      const audit = auditMarkazPaper(
        selected,
        usageStats,
        usedRangesInMarkaz,
        usedMutsInMarkaz,
        bestAttempts
      );
      selected.warnings = [...audit.hardErrors, ...audit.softWarnings];

      const usageRef: UsageItemRef = {
        rangeKeys: [q1Cand.id, q2Cand.id, q3Cand.id],
        mutashabihatIds: audit.chosenMutashabihatIds,
      };

      const candidatePaper: MarkazGeneratedPaper = {
        setIndex: setIdx,
        selected,
        audit,
        seedUsed: attemptSeed,
        usageRef,
      };

      // Keep the highest-quality result if retries still yield yellow/red
      if (
        !bestResult ||
        (bestResult.audit.status === 'red' && audit.status !== 'red') ||
        (bestResult.audit.status === 'yellow' && audit.status === 'green')
      ) {
        bestResult = candidatePaper;
      }

      if (audit.status !== 'red') {
        break;
      }
    }

    if (bestResult) {
      generatedPapers.push(bestResult);
      // Lock Tier 1 uniqueness immediately inside this Markaz run
      for (const rKey of bestResult.usageRef.rangeKeys) {
        usedRangesInMarkaz.add(rKey);
      }
      for (const mId of bestResult.usageRef.mutashabihatIds) {
        usedMutsInMarkaz.add(mId);
      }
    }
  }

  const nextUsageStatsPreview = incrementUsageStats(
    usageStats,
    markazId,
    generatedPapers.map((p) => p.usageRef)
  );
  const auditScorecard = buildScorecard(generatedPapers, usageStats);

  return {
    papers: generatedPapers,
    auditScorecard,
    nextUsageStatsPreview,
    markazSeed,
  };
}
