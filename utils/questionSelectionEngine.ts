import {
  buildMushafIndex,
  calculateAyahRangeLines,
  getDecadeForJuz,
  getVerifiedPageRecord,
  type MushafIndex,
} from './mushafDataStore';
import { isAllowedQuestionStart } from './duplicateStartGuard';
import {
  appendToHistoryIndex,
  buildHistoryIndex,
  canonicalPairKey,
  rangeSignature,
  type HistoryIndex,
} from './historyService';
import {
  DEFAULT_ELIGIBLE_RANGE,
  assertPlanIsLockedAndValid,
  type BlockPlan,
  type EligibleRangeConfig,
  type ExamCounts,
  type LockedExamPlan,
  type PreFlightOptions,
} from '../src/lib/examPreFlightEngine';
import {
  assertPaperFollowsThreeThirdsAndOrder,
  buildAllDivisionSegments,
  isPageInRanges,
  type DivisionKey,
  type DivisionThirds,
} from '../src/lib/divisionSegments';

export type ExamDivision = keyof ExamCounts;

export function decadeModeToDivision(decadeMode: DecadeMode): ExamDivision {
  if (decadeMode === '1-10') return 'p10_b1';
  if (decadeMode === '11-20') return 'p10_b2';
  if (decadeMode === '21-30') return 'p10_b3';
  return 'p30';
}

function compareSurahAyah(s1: number, a1: number, s2: number, a2: number): number {
  if (s1 !== s2) return s1 - s2;
  return a1 - a2;
}

/**
 * Policy v2.0 canonical Surah/Ayah inclusion check driven by EligibleRangeConfig:
 * Excludes Surah 1 & 2:1-15 (opening 3 pages), excludedSurahs, and clamps strictly at endSurahMax:endAyahMax (88:26).
 */
export function isSurahAyahEligible(
  surah: number,
  ayah: number,
  range: EligibleRangeConfig = DEFAULT_ELIGIBLE_RANGE
): boolean {
  if (range.excludedSurahs.includes(surah)) return false;
  if (surah === 2 && ayah < 16) return false;
  if (compareSurahAyah(surah, ayah, range.startSurahMin, 1) < 0) return false;
  if (compareSurahAyah(surah, ayah, range.endSurahMax, range.endAyahMax) > 0) return false;
  return true;
}

/**
 * Resolves EligibleRangeConfig from the loaded Mushaf dataset without altering DEFAULT_ELIGIBLE_RANGE math.
 */
export function resolveCanonicalEligibleRange(
  mushafDataset?: MushafDataset
): EligibleRangeConfig {
  if (!mushafDataset || mushafDataset.pages.length === 0) {
    return DEFAULT_ELIGIBLE_RANGE;
  }

  const maxPage = Math.max(...mushafDataset.pages.map((p) => p.page_number));
  if (maxPage < 611) {
    return DEFAULT_ELIGIBLE_RANGE;
  }

  const counts: [number, number, number] = [0, 0, 0];
  let startPage = DEFAULT_ELIGIBLE_RANGE.startPage;
  let endPageStrict = DEFAULT_ELIGIBLE_RANGE.endPageStrict;
  const seenPages: number[] = [];

  for (const page of mushafDataset.pages) {
    const hasEligible = page.lines.some(
      (line) =>
        line.line_type === 'text' &&
        line.segments.some((seg) =>
          isSurahAyahEligible(seg.surah_number, seg.ayah_number, DEFAULT_ELIGIBLE_RANGE)
        )
    );
    if (!hasEligible) continue;
    seenPages.push(page.page_number);
    const decade =
      page.decade ||
      (page.juz_number <= 10 ? '1-10' : page.juz_number <= 20 ? '11-20' : '21-30');
    if (decade === '1-10') counts[0]++;
    else if (decade === '11-20') counts[1]++;
    else counts[2]++;
  }

  if (seenPages.length > 0) {
    startPage = Math.min(...seenPages);
    endPageStrict = Math.max(...seenPages);
  }

  return {
    ...DEFAULT_ELIGIBLE_RANGE,
    mushafEdition: 'indopak_15_line_611',
    startPage,
    endPageStrict,
    blockPages:
      counts[0] > 0 && counts[1] > 0 && counts[2] > 0
        ? counts
        : DEFAULT_ELIGIBLE_RANGE.blockPages,
  };
}
import type {
  AyahRangeLineMetrics,
  DecadeId,
  DecadeMode,
  DifficultyLevel,
  MushafDataset,
  MutashabihatDataset,
  MutashabihatEntry,
  PageRegion,
  QuestionHistoryRecord,
  QuestionRole,
  VerificationPolicy,
} from './mushafTypes';

export interface RangeCandidate {
  id: string;
  surah_number: number;
  from_ayah: number;
  to_ayah: number;
  metrics: AyahRangeLineMetrics;
  /** All in-decade mutashabihat entries falling anywhere inside [from_ayah..to_ayah] */
  inDecadeMutashabihat: MutashabihatEntry[];
  /** In-decade mutashabihat strictly in the interior (from_ayah < primary_ayah < to_ayah) */
  middleMutashabihat: MutashabihatEntry[];
  /** True if any mutashabihat falls on the first or last ayah of the range */
  hasBoundaryMutashabihat: boolean;
  /** True if any mutashabihat (even complex >= 3) touches this range */
  hasComplexMutashabihat: boolean;
  maxMutashabihatDifficulty: number;
  /** Heuristic difficulty for Q2/Q3 balancing */
  difficulty: DifficultyLevel;
  verification_status: 'verified' | 'sample';
}

export interface SelectedQuestionItem {
  role: QuestionRole;
  surah_number: number;
  from_ayah: number;
  to_ayah: number;
  ayat_range_label: string;
  online_page: number;
  end_online_page: number;
  print_page?: number;
  end_print_page?: number;
  start_line: number;
  end_line: number;
  line_count: number;
  start_region: PageRegion;
  juz_number: number;
  decade: DecadeId;
  crosses_page: boolean;
  difficulty: DifficultyLevel;
  mutashabihat: MutashabihatEntry[];
  verification_status: 'verified' | 'sample';
}

export interface SelectedExamPaper {
  decade_mode: DecadeMode;
  division?: ExamDivision;
  questions: [SelectedQuestionItem, SelectedQuestionItem, SelectedQuestionItem];
  region_diversity_count: number;
  regions_used: PageRegion[];
  difficulty_profile: [DifficultyLevel, DifficultyLevel, DifficultyLevel];
  verification_policy: VerificationPolicy;
  warnings: string[];
  history_records: QuestionHistoryRecord[];
}

export interface ExamSelectionOptions {
  decadeMode: DecadeMode;
  division?: ExamDivision;
  /** Explicit per-slot decade assignment (e.g. for 20-Para 2:1 / 1:2 recipes) */
  decadesOverride?: [DecadeId, DecadeId, DecadeId];
  examCenterCode?: string;
  examCenterName?: string;
  markaz?: string;
  marhala?: string;
  paraGroup?: string;
  examDate?: string;
  targetMinLines?: number;
  targetMaxLines?: number;
  verificationPolicy?: VerificationPolicy;
  /** Enforce |page_i - page_j| >= 2 inside each 3-question paper (Policy v2.0, default true) */
  enforcePageSpacing?: boolean;
  /** Enforce max 1 shared question between any two papers (Policy v2.0, default true) */
  enforceZeroPairOverlap?: boolean;
  /** Enforce max reuse cap for any unique question */
  maxReuse?: number;
  /** Set of question IDs ("surah:from-to") already used in the active batch (batch isolation) */
  batchUsedIds?: Set<string>;
  /** Dynamic shortlist cap read from lockedPlan or pool size */
  candidateShortlistCap?: number;
  /** Block targets (minPool, slotMode, flexRange, zones) read strictly from lockedPlan.blocks */
  blockPlansByDecade?: Record<DecadeId, BlockPlan>;
  /** Tracks dynamic zone IDs and pool counts already used per Mushaf page */
  pageZoneUsage?: Map<number, { usedZones: Set<string>; count: number }>;
  /** Policy v2.1 Three-Thirds segment map built from lockedPlan.eligibleRange */
  segmentsMap?: Record<DivisionKey, DivisionThirds>;
  /** Enforce hard batch-isolation against historyIndex.batchUsedQuestions (defaults to true when maxReuse is set) */
  enforceBatchIsolation?: boolean;
  /** Optional deterministic seed for reproducible selection */
  seed?: number;
  batchId?: string;
  /** Optional owning paper ID for Policy v2.2 delete-and-reclaim tracking */
  paperId?: string;
}

/**
 * Returns the physical line number (1..15) of the very first ayah on a Mushaf page
 * (normally 1, or e.g. 3 when a Surah header + Bismillah occupy Lines 1–2).
 */
export function getFirstAyahLineOnPage(page: { lines?: Array<{ line_number: number; line_type: string; segments?: unknown[] }> } | undefined): number {
  if (!page?.lines) return 1;
  const firstTextLine = page.lines.find(
    (l) => l.line_type === 'text' && (!l.segments || l.segments.length > 0)
  );
  return firstTextLine ? firstTextLine.line_number : 1;
}

/**
 * Returns true if any question in the paper begins from the start of a Surah (`from_ayah === 1`).
 * Policy v2.2 refinement: when a paper contains at least one Surah-start question (Q1, Q2, or Q3),
 * Q1 is exempted from the page-start (`lines 1–5`) restriction and may start on lines `1–15`.
 */
export function paperHasSurahStart(
  questions: ReadonlyArray<{ from_ayah: number }>
): boolean {
  return questions.some((q) => q.from_ayah === 1);
}

/**
 * Policy v2.2 Q1 Page-Start Rule validator:
 * - Strict mode (default): Q1 MUST start at `firstAyahLineOnPage` (Line 1, or the
 *   first ayah after a Surah header/Bismillah on that page).
 * - Fallback mode (`allowStartRegionFallback: true`): allowed ONLY when strict
 *   page-start slots are exhausted by maxReuse limits; accepts Lines 1–5 only.
 * - Lines 6–15 are NEVER valid for Q1 unless the paper contains a Surah-start
 *   (`from_ayah === 1`) question (`paperHasSurahStart(questions) === true`).
 */
export function isValidQ1PageStart(
  startLine: number,
  firstAyahLineOnPage = 1,
  options: { allowStartRegionFallback?: boolean } = {}
): boolean {
  if (!Number.isFinite(startLine) || startLine < 1 || startLine > 5) return false;
  if (startLine === firstAyahLineOnPage) return true;
  if (options.allowStartRegionFallback) {
    return startLine >= 1 && startLine <= 5;
  }
  return false;
}

export function assertValidQ1PageStart(
  startLine: number,
  firstAyahLineOnPage = 1,
  options: { allowStartRegionFallback?: boolean } = {}
): void {
  if (!isValidQ1PageStart(startLine, firstAyahLineOnPage, options)) {
    throw new Error(
      `Q1_PAGE_START_VIOLATION: ১ নং প্রশ্ন অবশ্যই পৃষ্ঠার শুরু থেকে (লাইন ${firstAyahLineOnPage}${
        options.allowStartRegionFallback ? ' বা সর্বোচ্চ লাইন ১–৫' : ''
      }) শুরু হতে হবে; পাওয়া গেছে লাইন ${startLine}।`
    );
  }
}

export class PolicyEngineError extends Error {
  readonly code:
    | 'UNVERIFIED_DATASET'
    | 'NO_Q1_CANDIDATES'
    | 'NO_Q2_CANDIDATES'
    | 'NO_Q3_CANDIDATES'
    | 'NO_VALID_COMBINATION';

  constructor(
    code:
      | 'UNVERIFIED_DATASET'
      | 'NO_Q1_CANDIDATES'
      | 'NO_Q2_CANDIDATES'
      | 'NO_Q3_CANDIDATES'
      | 'NO_VALID_COMBINATION',
    message: string
  ) {
    super(message);
    this.name = 'PolicyEngineError';
    this.code = code;
  }
}

/**
 * Deterministic Mulberry32 PRNG for reproducible candidate tie-breaking.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Checks whether a Mutashabihat entry and ALL of its references stay strictly
 * inside the target decade.
 */
export function isMutashabihatStrictlyInDecade(
  entry: MutashabihatEntry,
  targetDecade: DecadeId
): boolean {
  if (getDecadeForJuz(entry.juz_number) !== targetDecade) return false;
  if (entry.decade !== targetDecade) return false;
  if (!entry.references || entry.references.length === 0) return false;
  return entry.references.every((ref) => getDecadeForJuz(ref.juz_number) === targetDecade);
}

function rangesOverlap(
  a: { surah_number: number; from_ayah: number; to_ayah: number },
  b: { surah_number: number; from_ayah: number; to_ayah: number }
): boolean {
  if (a.surah_number !== b.surah_number) return false;
  return a.from_ayah <= b.to_ayah && b.from_ayah <= a.to_ayah;
}

/**
 * Policy v2.0 Section 5: Reject same-page or adjacent-page collisions (|page_i - page_j| >= 2).
 */
export function hasPageCollision(a: RangeCandidate, b: RangeCandidate): boolean {
  for (const pa of a.metrics.pages_covered) {
    for (const pb of b.metrics.pages_covered) {
      if (Math.abs(pa - pb) < 2) return true;
    }
  }
  return false;
}

function isPageEligible(
  index: MushafIndex,
  pageNumber: number,
  verificationPolicy: VerificationPolicy
): boolean {
  const page = index.pagesByNumber.get(pageNumber);
  if (!page) return false;
  if (verificationPolicy === 'verified_only') {
    if (page.verification_status !== 'verified') return false;
    const verifiedPage = getVerifiedPageRecord(pageNumber);
    if (verifiedPage && verifiedPage.verification_status !== 'verified') return false;
  }
  return true;
}

/**
 * Builds all valid 10–12 line (configurable) Mushaf range candidates inside a given decade,
 * enforcing Policy v2.0 canonical Surah/Ayah boundaries (2:16 through 88:26 clamping).
 */
export function buildDecadeCandidates(
  index: MushafIndex,
  mutashabihatDataset: MutashabihatDataset,
  targetDecade: DecadeId,
  options: {
    targetMinLines?: number;
    targetMaxLines?: number;
    verificationPolicy?: VerificationPolicy;
    eligibleRange?: EligibleRangeConfig;
    enforceCanonicalBoundaries?: boolean;
  } = {}
): RangeCandidate[] {
  const minLines = options.targetMinLines ?? 10;
  const maxLines = options.targetMaxLines ?? 12;
  const verificationPolicy = options.verificationPolicy ?? 'verified_only';
  const enforceCanonical = options.enforceCanonicalBoundaries ?? true;
  const eligibleRange = options.eligibleRange ?? DEFAULT_ELIGIBLE_RANGE;

  // Index mutashabihat entries by surah:ayah
  const allMutByAyah = new Map<string, MutashabihatEntry[]>();
  const eligibleMutByAyah = new Map<string, MutashabihatEntry[]>();

  for (const entry of mutashabihatDataset.entries) {
    if (
      enforceCanonical &&
      !isSurahAyahEligible(entry.primary_surah, entry.primary_ayah, eligibleRange)
    ) {
      continue;
    }

    const key = `${entry.primary_surah}:${entry.primary_ayah}`;
    const allList = allMutByAyah.get(key) || [];
    allList.push(entry);
    allMutByAyah.set(key, allList);

    const verifiedOk =
      verificationPolicy === 'allow_sample' ||
      entry.verified === true ||
      entry.verification_status === 'verified';

    const refsInCanonical =
      !enforceCanonical ||
      entry.references.every((r) =>
        isSurahAyahEligible(r.surah_number, r.ayah_number, eligibleRange)
      );

    if (verifiedOk && refsInCanonical && isMutashabihatStrictlyInDecade(entry, targetDecade)) {
      const eList = eligibleMutByAyah.get(key) || [];
      eList.push(entry);
      eligibleMutByAyah.set(key, eList);
    }
  }

  const candidates: RangeCandidate[] = [];

  index.surahAyahs.forEach((rawAyahs, surahNumber) => {
    const ayahs = enforceCanonical
      ? rawAyahs.filter((a) => isSurahAyahEligible(surahNumber, a, eligibleRange))
      : rawAyahs;

    for (let i = 0; i < ayahs.length; i++) {
      const fromAyah = ayahs[i];
      // Exact-Duplicate Start Guard & Surah-Start Exception:
      // allow from_ayah === 1 (disambiguated via rendered opening prefix); block mid-surah verbatim duplicates.
      if (!isAllowedQuestionStart(surahNumber, fromAyah)) {
        continue;
      }

      // Incremental line/page tracking across contiguous ayahs (matches calculateAyahRangeLines identically
      // while avoiding O(N^2) Set allocations and skipping off-decade surahs immediately).
      const uniqueLines = new Set<string>();
      const pagesSet = new Set<number>();
      type OccItem = {
        page_number: number;
        print_page?: number;
        line_number: number;
        juz_number: number;
        decade: DecadeId;
        region: PageRegion;
      };
      let firstOcc: OccItem | null = null;
      let lastOcc: OccItem | null = null;
      let decadeValidSoFar = true;

      for (let j = i; j < ayahs.length; j++) {
        const toAyah = ayahs[j];
        // Require contiguous ayah numbering (also halts at 88:26 clamping boundary)
        if (j > i && ayahs[j] !== ayahs[j - 1] + 1) break;

        const occs = index.ayahOccurrences.get(`${surahNumber}:${toAyah}`);
        if (!occs || occs.length === 0) break;

        for (const occ of occs) {
          uniqueLines.add(`${occ.page_number}:${occ.line_number}`);
          pagesSet.add(occ.page_number);

          if (
            !firstOcc ||
            occ.page_number < firstOcc.page_number ||
            (occ.page_number === firstOcc.page_number && occ.line_number < firstOcc.line_number)
          ) {
            firstOcc = occ;
          }

          if (
            !lastOcc ||
            occ.page_number > lastOcc.page_number ||
            (occ.page_number === lastOcc.page_number && occ.line_number > lastOcc.line_number)
          ) {
            lastOcc = occ;
          }

          const p = index.pagesByNumber.get(occ.page_number);
          if (
            !p ||
            (p.decade || getDecadeForJuz(p.juz_number)) !== targetDecade ||
            !isPageEligible(index, occ.page_number, verificationPolicy)
          ) {
            decadeValidSoFar = false;
          }
        }

        if (!firstOcc || !lastOcc) break;
        if (firstOcc.decade !== targetDecade) break;
        if (!decadeValidSoFar) break;

        if (uniqueLines.size > maxLines) {
          // Since adding more ayahs only increases or maintains line_count, stop extending from i
          break;
        }
        if (uniqueLines.size < minLines) {
          continue;
        }

        const pagesCovered = Array.from(pagesSet).sort((a, b) => a - b);
        const metrics = {
          surah_number: surahNumber,
          from_ayah: fromAyah,
          to_ayah: toAyah,
          start_page: firstOcc.page_number,
          end_page: lastOcc.page_number,
          start_print_page:
            firstOcc.print_page ?? index.pagesByNumber.get(firstOcc.page_number)?.print_page,
          end_print_page:
            lastOcc.print_page ?? index.pagesByNumber.get(lastOcc.page_number)?.print_page,
          start_line: firstOcc.line_number,
          end_line: lastOcc.line_number,
          line_count: uniqueLines.size,
          start_region: firstOcc.region,
          juz_number: firstOcc.juz_number,
          decade: firstOcc.decade,
          crosses_page: firstOcc.page_number !== lastOcc.page_number,
          pages_covered: pagesCovered,
        };

        const inDecadeMutashabihat: MutashabihatEntry[] = [];
        const middleMutashabihat: MutashabihatEntry[] = [];
        let hasBoundaryMutashabihat = false;
        let hasComplexMutashabihat = false;
        let maxMutDiff = 0;

        for (let a = fromAyah; a <= toAyah; a++) {
          const key = `${surahNumber}:${a}`;
          const allEntries = allMutByAyah.get(key) || [];
          for (const m of allEntries) {
            if (m.difficulty >= 3) hasComplexMutashabihat = true;
            if (m.difficulty > maxMutDiff) maxMutDiff = m.difficulty;
          }

          const eligibleEntries = eligibleMutByAyah.get(key) || [];
          for (const m of eligibleEntries) {
            inDecadeMutashabihat.push(m);
            if (a > fromAyah && a < toAyah) {
              middleMutashabihat.push(m);
            } else {
              hasBoundaryMutashabihat = true;
            }
          }
        }

        const difficulty: DifficultyLevel =
          maxMutDiff >= 4 ? 'hard' : maxMutDiff >= 2 ? 'medium' : 'easy';

        const allPagesVerified = metrics.pages_covered.every((pNum) => {
          const p = index.pagesByNumber.get(pNum);
          return p?.verification_status === 'verified';
        });
        const allMutsVerified = inDecadeMutashabihat.every(
          (m) => m.verified || m.verification_status === 'verified'
        );

        candidates.push({
          id: `${surahNumber}:${fromAyah}-${toAyah}`,
          surah_number: surahNumber,
          from_ayah: fromAyah,
          to_ayah: toAyah,
          metrics,
          inDecadeMutashabihat,
          middleMutashabihat,
          hasBoundaryMutashabihat,
          hasComplexMutashabihat,
          maxMutashabihatDifficulty: maxMutDiff,
          difficulty,
          verification_status: allPagesVerified && allMutsVerified ? 'verified' : 'sample',
        });
      }
    }
  });

  return candidates;
}

function scoreCandidateRepetition(
  candidate: RangeCandidate,
  historyIndex: HistoryIndex,
  examCenterCode?: string
): number {
  const rSig = rangeSignature(
    candidate.surah_number,
    candidate.from_ayah,
    candidate.to_ayah
  );
  const rangeUses = historyIndex.rangeCounts.get(rSig) || 0;
  const pageUses = historyIndex.pageCounts.get(candidate.metrics.start_page) || 0;

  let mutUses = 0;
  for (const m of candidate.middleMutashabihat) {
    mutUses += historyIndex.mutashabihatCounts.get(m.id) || 0;
  }

  const centerAlreadyUsed =
    examCenterCode && historyIndex.centerRangeSet.has(`${examCenterCode}:${rSig}`) ? 1 : 0;

  return centerAlreadyUsed * 100000 + rangeUses * 100 + mutUses * 25 + pageUses * 5;
}

function toSelectedQuestionItem(
  role: QuestionRole,
  candidate: RangeCandidate,
  difficultyOverride?: DifficultyLevel
): SelectedQuestionItem {
  const m = candidate.metrics;
  const verifiedStart = getVerifiedPageRecord(m.start_page);
  const verifiedEnd = getVerifiedPageRecord(m.end_page);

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
    difficulty: difficultyOverride ?? candidate.difficulty,
    mutashabihat: role === 'Q1_EASY' ? [] : candidate.middleMutashabihat,
    verification_status: candidate.verification_status,
  };
}

function buildPaperHistoryRecords(
  paper: [SelectedQuestionItem, SelectedQuestionItem, SelectedQuestionItem],
  options: ExamSelectionOptions
): QuestionHistoryRecord[] {
  const examDate = options.examDate || new Date().toISOString().slice(0, 10);
  const batchSuffix = options.batchId ? `_${options.batchId}` : '';

  return paper.map((q, idx) => ({
    id: `${examDate}_${options.examCenterCode || 'manual'}_q${idx + 1}_${q.surah_number}_${q.from_ayah}_${q.to_ayah}${batchSuffix}`,
    ...(options.paperId ? { paper_id: options.paperId } : {}),
    exam_date: examDate,
    decade_mode: options.decadeMode,
    resolved_decade: q.decade,
    marhala: options.marhala || '',
    para_group: options.paraGroup || '',
    exam_center_code: options.examCenterCode || '',
    exam_center_name: options.examCenterName || '',
    markaz: options.markaz || '',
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
}

export interface PolicyEngineContext {
  mushafIndex: MushafIndex;
  mutashabihatDataset: MutashabihatDataset;
  eligibleRange: EligibleRangeConfig;
  candidatesByDecade: Map<DecadeId, RangeCandidate[]>;
}

/**
 * Pre-computes all valid decade candidates once so generating 3,000 papers
 * executes in milliseconds without rebuilding candidate lists per paper.
 */
const policyContextCache = new WeakMap<
  MushafDataset,
  WeakMap<MutashabihatDataset, Map<string, PolicyEngineContext>>
>();

export function createPolicyEngineContext(
  mushafDataset: MushafDataset,
  mutashabihatDataset: MutashabihatDataset,
  options: {
    targetMinLines?: number;
    targetMaxLines?: number;
    verificationPolicy?: VerificationPolicy;
    eligibleRange?: EligibleRangeConfig;
    enforceCanonicalBoundaries?: boolean;
  } = {}
): PolicyEngineContext {
  const verificationPolicy = options.verificationPolicy ?? 'verified_only';
  const minLines = options.targetMinLines ?? 10;
  const maxLines = options.targetMaxLines ?? 12;
  const enforceCanonical = options.enforceCanonicalBoundaries ?? true;
  const eligibleKey = options.eligibleRange
    ? `${options.eligibleRange.startPage}-${options.eligibleRange.endPageStrict}-${options.eligibleRange.endSurahMax}:${options.eligibleRange.endAyahMax}`
    : 'canonical';
  const cacheKey = `${verificationPolicy}|${minLines}|${maxLines}|${enforceCanonical}|${eligibleKey}`;

  let byMut = policyContextCache.get(mushafDataset);
  const cachedByKey = byMut?.get(mutashabihatDataset)?.get(cacheKey);
  if (cachedByKey) {
    return cachedByKey;
  }

  if (verificationPolicy === 'verified_only') {
    const hasVerifiedPages = mushafDataset.pages.some(
      (p) => p.verification_status === 'verified'
    );
    const hasVerifiedMutashabihat = mutashabihatDataset.entries.some(
      (e) => e.verified === true || e.verification_status === 'verified'
    );

    if (!hasVerifiedPages || !hasVerifiedMutashabihat) {
      throw new PolicyEngineError(
        'UNVERIFIED_DATASET',
        'Verified line-level Mushaf and Mutashabihat datasets are required when verificationPolicy="verified_only". Load verified JSON files or pass verificationPolicy="allow_sample" for testing.'
      );
    }
  }

  const eligibleRange =
    options.eligibleRange ?? resolveCanonicalEligibleRange(mushafDataset);
  const mushafIndex = buildMushafIndex(mushafDataset);
  const candidatesByDecade = new Map<DecadeId, RangeCandidate[]>();

  (['1-10', '11-20', '21-30'] as DecadeId[]).forEach((decade) => {
    candidatesByDecade.set(
      decade,
      buildDecadeCandidates(mushafIndex, mutashabihatDataset, decade, {
        ...options,
        eligibleRange,
      })
    );
  });

  const built: PolicyEngineContext = {
    mushafIndex,
    mutashabihatDataset,
    eligibleRange,
    candidatesByDecade,
  };

  if (!byMut) {
    byMut = new WeakMap();
    policyContextCache.set(mushafDataset, byMut);
  }
  let byKey = byMut.get(mutashabihatDataset);
  if (!byKey) {
    byKey = new Map();
    byMut.set(mutashabihatDataset, byKey);
  }
  byKey.set(cacheKey, built);

  return built;
}

/**
 * Selects a 3-question exam paper strictly following POLICY.md (Version 2.0).
 */
export function selectExamPaper(
  context: PolicyEngineContext,
  options: ExamSelectionOptions,
  historyIndex: HistoryIndex = buildHistoryIndex([])
): SelectedExamPaper {
  const verificationPolicy = options.verificationPolicy ?? 'verified_only';
  const enforcePageSpacing = options.enforcePageSpacing ?? true;
  const enforceZeroPairOverlap = options.enforceZeroPairOverlap ?? true;
  const rng = createSeededRng(options.seed ?? 1447);
  const warnings: string[] = [];

  const [q1Decade, q2Decade, q3Decade]: [DecadeId, DecadeId, DecadeId] =
    options.decadesOverride ?? [
      options.decadeMode === 'all_three' ? '1-10' : options.decadeMode,
      options.decadeMode === 'all_three' ? '11-20' : options.decadeMode,
      options.decadeMode === 'all_three' ? '21-30' : options.decadeMode,
    ];

  const enforceBatchIsolation = options.enforceBatchIsolation ?? options.maxReuse !== undefined;
  const isAllowedByReuseAndBatch = (c: RangeCandidate) => {
    if (options.batchUsedIds?.has(c.id)) return false;
    if (
      enforceBatchIsolation &&
      options.batchId &&
      historyIndex.batchUsedQuestions.get(options.batchId)?.has(c.id)
    ) {
      return false;
    }
    if (options.maxReuse !== undefined) {
      const used = historyIndex.rangeCounts.get(c.id) || 0;
      if (used >= options.maxReuse) return false;
    }
    return true;
  };

  const resolvedDivision: DivisionKey | undefined =
    options.division ?? (options.segmentsMap ? decadeModeToDivision(options.decadeMode) : undefined);
  const activeSegment =
    resolvedDivision && options.segmentsMap ? options.segmentsMap[resolvedDivision] : undefined;

  const q1PoolAll = (context.candidatesByDecade.get(q1Decade) || []).filter(
    (c) =>
      isAllowedByReuseAndBatch(c) &&
      (!activeSegment || isPageInRanges(c.metrics.start_page, activeSegment.q1Ranges))
  );
  const q2PoolAll = (context.candidatesByDecade.get(q2Decade) || []).filter(
    (c) =>
      isAllowedByReuseAndBatch(c) &&
      (!activeSegment || isPageInRanges(c.metrics.start_page, activeSegment.q2Ranges))
  );
  const q3PoolAll = (context.candidatesByDecade.get(q3Decade) || []).filter(
    (c) =>
      isAllowedByReuseAndBatch(c) &&
      (!activeSegment || isPageInRanges(c.metrics.start_page, activeSegment.q3Ranges))
  );

  // Q1 (Easy + Policy v2.2 Page-Start Rule with Surah-start exemption):
  // Default: prefer zero-mutashabihat starting at Line 1 (or first ayah after Surah header/Bismillah).
  // Fallback: Lines 1–5 only when strict page-start slots are exhausted.
  // Case A: Q1 itself starting at `from_ayah === 1` is exempt (lines 1–15 allowed).
  // Case B: When Q2 or Q3 starts at `from_ayah === 1`, Q1 may be chosen from lines 1–15.
  const firstLineForCandidate = (c: RangeCandidate) =>
    getFirstAyahLineOnPage(context.mushafIndex.pagesByNumber.get(c.metrics.start_page));

  const q1EasyStrict = q1PoolAll.filter(
    (c) =>
      c.inDecadeMutashabihat.length === 0 &&
      isValidQ1PageStart(c.metrics.start_line, firstLineForCandidate(c), {
        allowStartRegionFallback: false,
      })
  );
  const q1MildStrict = q1PoolAll.filter(
    (c) =>
      !c.hasComplexMutashabihat &&
      isValidQ1PageStart(c.metrics.start_line, firstLineForCandidate(c), {
        allowStartRegionFallback: false,
      })
  );
  const q1EasyFallback = q1PoolAll.filter(
    (c) =>
      c.inDecadeMutashabihat.length === 0 &&
      isValidQ1PageStart(c.metrics.start_line, firstLineForCandidate(c), {
        allowStartRegionFallback: true,
      })
  );
  const q1MildFallback = q1PoolAll.filter(
    (c) =>
      !c.hasComplexMutashabihat &&
      isValidQ1PageStart(c.metrics.start_line, firstLineForCandidate(c), {
        allowStartRegionFallback: true,
      })
  );
  // Case A: Surah-start Q1 candidates (from_ayah === 1) allowed on lines 1–15
  const q1SurahStartEasy = q1PoolAll.filter(
    (c) => c.from_ayah === 1 && c.inDecadeMutashabihat.length === 0
  );
  const q1SurahStartMild = q1PoolAll.filter(
    (c) => c.from_ayah === 1 && !c.hasComplexMutashabihat
  );
  // Case B: Easy Q1 candidates across lines 1–15 (used only when Q2 or Q3 has from_ayah === 1)
  const q1ExemptEasy = q1PoolAll.filter((c) => c.inDecadeMutashabihat.length === 0);
  const q1ExemptMild = q1PoolAll.filter((c) => !c.hasComplexMutashabihat);
  const q1ExemptPool = q1ExemptEasy.length > 0 ? q1ExemptEasy : q1ExemptMild;

  let q1Candidates: RangeCandidate[];
  if (q1EasyStrict.length > 0) {
    q1Candidates = q1EasyStrict;
  } else if (q1MildStrict.length > 0) {
    q1Candidates = q1MildStrict;
    warnings.push('Q1 fell back to mild mutashabihat (difficulty <= 2) at page start due to limited pool.');
  } else if (q1EasyFallback.length > 0) {
    q1Candidates = q1EasyFallback;
    warnings.push('Q1 fell back from Line 1 to Start region (Lines 1–5) because strict page-start slots were exhausted.');
  } else if (q1MildFallback.length > 0) {
    q1Candidates = q1MildFallback;
    warnings.push('Q1 fell back to Start region (Lines 1–5) with mild mutashabihat due to exhausted strict slots.');
  } else if (q1SurahStartEasy.length > 0) {
    q1Candidates = q1SurahStartEasy;
  } else if (q1SurahStartMild.length > 0) {
    q1Candidates = q1SurahStartMild;
  } else if (q1ExemptPool.length > 0) {
    // Allow only if combo assembly pairs with a Q2/Q3 Surah-start (from_ayah === 1)
    q1Candidates = q1ExemptPool;
  } else {
    throw new PolicyEngineError(
      'NO_Q1_CANDIDATES',
      `No eligible Q1 (Easy, Page-Start / Lines 1–5 or Surah-Start exemption, 10–12 lines) candidates found in decade ${q1Decade}.`
    );
  }

  // Merge Case A Surah-start Q1 candidates (lines 6–15) into q1Candidates so they remain selectable
  const q1CandidateIds = new Set(q1Candidates.map((c) => c.id));
  const extraSurahStarts = q1SurahStartEasy.length > 0 ? q1SurahStartEasy : q1SurahStartMild;
  for (const c of extraSurahStarts) {
    if (!q1CandidateIds.has(c.id)) {
      q1Candidates = [...q1Candidates, c];
      q1CandidateIds.add(c.id);
    }
  }

  // Q2 (Mutashabihat Focus): must have >= 1 in-decade mutashabihat strictly in the middle, never on boundaries
  const q2Candidates = q2PoolAll.filter(
    (c) => c.middleMutashabihat.length > 0 && !c.hasBoundaryMutashabihat
  );
  if (q2Candidates.length === 0) {
    throw new PolicyEngineError(
      'NO_Q2_CANDIDATES',
      `No eligible Q2 (Middle-placed Mutashabihat, 10-12 lines) candidates found in decade ${q2Decade}.`
    );
  }

  // Q3 (Balanced): must have >= 1 in-decade mutashabihat strictly in the middle, never on boundaries
  const q3Candidates = q3PoolAll.filter(
    (c) => c.middleMutashabihat.length > 0 && !c.hasBoundaryMutashabihat
  );
  if (q3Candidates.length === 0) {
    throw new PolicyEngineError(
      'NO_Q3_CANDIDATES',
      `No eligible Q3 (Middle-placed Mutashabihat, 10-12 lines) candidates found in decade ${q3Decade}.`
    );
  }

  // Dynamic shortlist across Start / Middle / End regions (no hard-coded per-page targets)
  const shortlistCap = options.candidateShortlistCap ?? 30;
  const rankPoolWithDiversity = (pool: RangeCandidate[], totalCap: number) => {
    const scored = pool.map((c) => ({
      c,
      rep: scoreCandidateRepetition(c, historyIndex, options.examCenterCode),
      jitter: rng() * 0.5,
    }));
    scored.sort((a, b) => a.rep + a.jitter - (b.rep + b.jitter));

    const regionQuota = Math.max(1, Math.ceil(totalCap / 3));
    const regionCounts: Record<PageRegion, number> = { start: 0, middle: 0, end: 0 };
    const picked: Array<{ c: RangeCandidate; rep: number }> = [];
    const seen = new Set<string>();

    for (const item of scored) {
      const reg = item.c.metrics.start_region;
      if (regionCounts[reg] < regionQuota) {
        picked.push({ c: item.c, rep: item.rep });
        seen.add(item.c.id);
        regionCounts[reg]++;
        if (picked.length >= totalCap) break;
      }
    }

    if (picked.length < totalCap) {
      for (const item of scored) {
        if (seen.has(item.c.id)) continue;
        picked.push({ c: item.c, rep: item.rep });
        if (picked.length >= totalCap) break;
      }
    }

    return picked;
  };

  const q1Top = rankPoolWithDiversity(q1Candidates, shortlistCap);
  const q2Top = rankPoolWithDiversity(q2Candidates, shortlistCap);
  const q3Top = rankPoolWithDiversity(q3Candidates, shortlistCap);
  const q1TopIds = new Set(q1Top.map((x) => x.c.id));
  const q1ExemptExtras = rankPoolWithDiversity(q1ExemptPool, Math.min(shortlistCap, 15)).filter(
    (x) => !q1TopIds.has(x.c.id)
  );
  const q1PageStartOk = new Map<string, boolean>();
  const isQ1CandPageStart = (c: RangeCandidate) => {
    const cached = q1PageStartOk.get(c.id);
    if (cached !== undefined) return cached;
    const ok = isValidQ1PageStart(c.metrics.start_line, firstLineForCandidate(c), {
      allowStartRegionFallback: true,
    });
    q1PageStartOk.set(c.id, ok);
    return ok;
  };

  let bestCombo: {
    q1: RangeCandidate;
    q2: RangeCandidate;
    q3: RangeCandidate;
    totalScore: number;
    q2Diff: DifficultyLevel;
    q3Diff: DifficultyLevel;
    diversityCount: number;
  } | null = null;

  const evaluateCombo = (
    q1: RangeCandidate,
    rep1: number,
    q2: RangeCandidate,
    rep2: number,
    q3: RangeCandidate,
    rep3: number,
    q2MutIds: Set<string>,
    q2Diff: DifficultyLevel
  ): typeof bestCombo => {
    const hasSurahStart = q1.from_ayah === 1 || q2.from_ayah === 1 || q3.from_ayah === 1;
    // Strict default rule: when NO question in the paper starts at Ayah 1, Q1 MUST be page-start (lines 1–5)
    if (!hasSurahStart && !isQ1CandPageStart(q1)) return null;

    if (rangesOverlap(q1, q2) || rangesOverlap(q1, q3) || rangesOverlap(q2, q3)) return null;
    if (
      enforcePageSpacing &&
      (hasPageCollision(q1, q2) || hasPageCollision(q1, q3) || hasPageCollision(q2, q3))
    ) {
      return null;
    }
    if (
      activeSegment &&
      (q2.metrics.start_page - q1.metrics.start_page < 2 ||
        q3.metrics.start_page - q2.metrics.start_page < 2)
    ) {
      return null;
    }
    if (
      enforceZeroPairOverlap &&
      (historyIndex.pairSignatures.has(canonicalPairKey(q1.id, q2.id)) ||
        historyIndex.pairSignatures.has(canonicalPairKey(q1.id, q3.id)) ||
        historyIndex.pairSignatures.has(canonicalPairKey(q2.id, q3.id)))
    ) {
      return null;
    }

    // Distinct mutashabihat from Q2 (POLICY.md Section 3)
    if (q3.middleMutashabihat.some((m) => q2MutIds.has(m.id))) return null;

    // Policy v2.2 Region diversity: prefer 3 distinct regions; strongly keep Start -> Middle -> End
    const r1 = q1.metrics.start_region;
    const r2 = q2.metrics.start_region;
    const r3 = q3.metrics.start_region;
    const diversityCount =
      r1 === r2 && r2 === r3 ? 1 : r1 !== r2 && r2 !== r3 && r1 !== r3 ? 3 : 2;
    const isIdealStartMiddleEnd =
      r1 === 'start' &&
      ((r2 === 'middle' && r3 === 'end') || (r2 === 'end' && r3 === 'middle'));
    const diversityBonus = isIdealStartMiddleEnd
      ? -1000
      : diversityCount === 3
      ? -800
      : diversityCount === 2
      ? -200
      : 0;

    // Difficulty balance: Q1 is 'easy'; Q2 & Q3 aim for complementary ('medium' + 'hard')
    const q3Diff: DifficultyLevel = q3.difficulty === 'easy' ? 'medium' : q3.difficulty;
    const isBalancedPair = q2Diff !== q3Diff;
    const balanceBonus = isBalancedPair ? -400 : 0;

    // Intra-page dynamic zone & flexRange penalty read strictly from lockedPlan.blocks
    let zonePenalty = 0;
    if (options.blockPlansByDecade && options.pageZoneUsage) {
      const checkZone = (cand: RangeCandidate) => {
        const bp = options.blockPlansByDecade![cand.metrics.decade];
        if (!bp || bp.zones.length === 0) return 0;
        const zone = bp.zones.find(
          (z) => cand.metrics.start_line >= z.startLine && cand.metrics.start_line <= z.endLine
        );
        const usage = options.pageZoneUsage!.get(cand.metrics.start_page);
        if (!usage) return 0;
        let p = 0;
        if (usage.count >= bp.flexRange[1]) p += 5000;
        else if (bp.slotMode > 0 && usage.count >= bp.slotMode) p += 60;
        if (zone && usage.usedZones.has(zone.id)) p += 250;
        return p;
      };
      zonePenalty = checkZone(q1) + checkZone(q2) + checkZone(q3);
    }

    const totalScore =
      rep1 + rep2 + rep3 + diversityBonus + balanceBonus + zonePenalty + rng() * 0.25;

    return {
      q1,
      q2,
      q3,
      totalScore,
      q2Diff,
      q3Diff,
      diversityCount,
    };
  };

  for (const { c: q2, rep: rep2 } of q2Top) {
    const q2MutIds = new Set(q2.middleMutashabihat.map((m) => m.id));
    const q2Diff: DifficultyLevel = q2.difficulty === 'easy' ? 'medium' : q2.difficulty;

    for (const { c: q3, rep: rep3 } of q3Top) {
      if (rangesOverlap(q2, q3)) continue;
      if (enforcePageSpacing && hasPageCollision(q2, q3)) continue;
      if (activeSegment && q3.metrics.start_page - q2.metrics.start_page < 2) continue;
      if (
        enforceZeroPairOverlap &&
        historyIndex.pairSignatures.has(canonicalPairKey(q2.id, q3.id))
      ) {
        continue;
      }
      if (q3.middleMutashabihat.some((m) => q2MutIds.has(m.id))) continue;

      for (const { c: q1, rep: rep1 } of q1Top) {
        const candidate = evaluateCombo(q1, rep1, q2, rep2, q3, rep3, q2MutIds, q2Diff);
        if (candidate && (!bestCombo || candidate.totalScore < bestCombo.totalScore)) {
          bestCombo = candidate;
        }
      }

      // Case B: when Q2 or Q3 starts at Ayah 1, also allow Q1 from lines 1–15
      if (q2.from_ayah === 1 || q3.from_ayah === 1) {
        for (const { c: q1, rep: rep1 } of q1ExemptExtras) {
          const candidate = evaluateCombo(q1, rep1, q2, rep2, q3, rep3, q2MutIds, q2Diff);
          if (candidate && (!bestCombo || candidate.totalScore < bestCombo.totalScore)) {
            bestCombo = candidate;
          }
        }
      }
    }
  }

  if (!bestCombo) {
    throw new PolicyEngineError(
      'NO_VALID_COMBINATION',
      `Could not find a non-overlapping Q1/Q2/Q3 combination satisfying Policy v2.0 constraints for "${options.division || options.decadeMode}".`
    );
  }

  if (bestCombo.diversityCount < 3) {
    warnings.push(
      `Region diversity achieved ${bestCombo.diversityCount}/3 distinct page regions (${bestCombo.q1.metrics.start_region}, ${bestCombo.q2.metrics.start_region}, ${bestCombo.q3.metrics.start_region}).`
    );
  }
  if (bestCombo.q2Diff === bestCombo.q3Diff) {
    warnings.push(
      `Q2 and Q3 both resolved to "${bestCombo.q2Diff}" difficulty within available Mutashabihat pool.`
    );
  }

  const q1Item = toSelectedQuestionItem('Q1_EASY', bestCombo.q1, 'easy');
  const q2Item = toSelectedQuestionItem('Q2_MUTASHABIHAT', bestCombo.q2, bestCombo.q2Diff);
  const q3Item = toSelectedQuestionItem('Q3_BALANCED', bestCombo.q3, bestCombo.q3Diff);
  const questions: [SelectedQuestionItem, SelectedQuestionItem, SelectedQuestionItem] = [
    q1Item,
    q2Item,
    q3Item,
  ];

  // Enforce Policy v2.2 Q1 Page-Start Rule before returning (exempt when any question starts at Ayah 1)
  if (!paperHasSurahStart(questions)) {
    assertValidQ1PageStart(
      q1Item.start_line,
      getFirstAyahLineOnPage(context.mushafIndex.pagesByNumber.get(q1Item.online_page)),
      { allowStartRegionFallback: true }
    );
  }

  if (resolvedDivision && options.segmentsMap) {
    assertPaperFollowsThreeThirdsAndOrder(
      resolvedDivision,
      [q1Item.online_page, q2Item.online_page, q3Item.online_page],
      options.segmentsMap
    );
  }

  const historyRecords = buildPaperHistoryRecords(questions, options);

  return {
    decade_mode: options.decadeMode,
    ...(options.division ? { division: options.division } : {}),
    questions,
    region_diversity_count: bestCombo.diversityCount,
    regions_used: [q1Item.start_region, q2Item.start_region, q3Item.start_region],
    difficulty_profile: ['easy', bestCombo.q2Diff, bestCombo.q3Diff],
    verification_policy: verificationPolicy,
    warnings,
    history_records: historyRecords,
  };
}

export interface BatchCenterTarget {
  examCenterCode: string;
  examCenterName: string;
  markaz: string;
  marhala: string;
  paraGroup: string;
  decadeMode: DecadeMode;
  division?: ExamDivision;
  batchIndex?: number;
}

/**
 * Resolves exact per-question decade triples across all 7 Policy v2.0 divisions,
 * honoring lockedPlan.twentyParaRecipes (2:1 / 1:2 load balancing).
 */
export function buildDivisionDecadeSequence(
  division: ExamDivision,
  count: number,
  lockedPlan: LockedExamPlan
): Array<[DecadeId, DecadeId, DecadeId]> {
  const triples: Array<[DecadeId, DecadeId, DecadeId]> = [];
  if (division === 'p10_b1') {
    for (let i = 0; i < count; i++) triples.push(['1-10', '1-10', '1-10']);
    return triples;
  }
  if (division === 'p10_b2') {
    for (let i = 0; i < count; i++) triples.push(['11-20', '11-20', '11-20']);
    return triples;
  }
  if (division === 'p10_b3') {
    for (let i = 0; i < count; i++) triples.push(['21-30', '21-30', '21-30']);
    return triples;
  }
  if (division === 'p30') {
    for (let i = 0; i < count; i++) triples.push(['1-10', '11-20', '21-30']);
    return triples;
  }

  const pairMap: Record<'p20_12' | 'p20_23' | 'p20_13', [DecadeId, DecadeId]> = {
    p20_12: ['1-10', '11-20'],
    p20_23: ['11-20', '21-30'],
    p20_13: ['1-10', '21-30'],
  };
  const [dFirst, dSecond] = pairMap[division];
  const recipe = lockedPlan.twentyParaRecipes[division];
  const totalRecipe = recipe.twoFirstOneSecond + recipe.oneFirstTwoSecond;

  for (let i = 0; i < count; i++) {
    const useTwoFirst =
      totalRecipe > 0
        ? i < recipe.twoFirstOneSecond || (i >= totalRecipe && i % 2 === 0)
        : i % 2 === 0;
    triples.push(
      useTwoFirst ? [dFirst, dFirst, dSecond] : [dFirst, dSecond, dSecond]
    );
  }
  return triples;
}

/**
 * Policy v2.0 Locked Batch Generator:
 * Enforces assertPlanIsLockedAndValid() on line 1, plus |page_i - page_j| >= 2,
 * 88:26 clamping, batch isolation, maxReuse, and zero pair-overlap.
 */
export function generateLockedExamBatch(
  context: PolicyEngineContext,
  lockedPlan: LockedExamPlan | null,
  currentCounts: ExamCounts,
  currentOptions: PreFlightOptions,
  targets: BatchCenterTarget[],
  options: {
    examDate?: string;
    verificationPolicy?: VerificationPolicy;
    baseSeed?: number;
    batchId?: string;
    initialHistory?: QuestionHistoryRecord[];
  } = {}
): {
  papers: SelectedExamPaper[];
  historyIndex: HistoryIndex;
} {
  // MANDATORY PRE-FLIGHT GATE (POLICY.md Section 1)
  assertPlanIsLockedAndValid(lockedPlan, currentCounts, currentOptions);

  // Read all block targets, recipes & Policy v2.1 Three-Thirds page segments strictly from lockedPlan
  const [block1, block2, block3] = lockedPlan.blocks;
  const segmentsMap = buildAllDivisionSegments(lockedPlan.eligibleRange);
  const blockPlansByDecade: Record<DecadeId, BlockPlan> = {
    '1-10': block1,
    '11-20': block2,
    '21-30': block3,
  };

  const historyIndex = buildHistoryIndex(
    options.initialHistory ? [...options.initialHistory] : []
  );
  const baseSeed = options.baseSeed ?? 1447;
  const papers: SelectedExamPaper[] = [];
  const batchUsedMap = new Map<number, Set<string>>();
  const pageZoneUsage = new Map<number, { usedZones: Set<string>; count: number }>();
  const targetBatches = lockedPlan.options.targetBatches;
  const perBatchSize = Math.max(1, Math.ceil(targets.length / targetBatches));

  // Pre-compute 20-para recipe queues per division strictly from lockedPlan.twentyParaRecipes
  const divisionGroups = new Map<ExamDivision, number[]>();
  targets.forEach((t, idx) => {
    const div: ExamDivision =
      t.division ||
      (t.decadeMode === '1-10'
        ? 'p10_b1'
        : t.decadeMode === '11-20'
        ? 'p10_b2'
        : t.decadeMode === '21-30'
        ? 'p10_b3'
        : 'p30');
    const arr = divisionGroups.get(div) || [];
    arr.push(idx);
    divisionGroups.set(div, arr);
  });

  const decadesByIndex: Array<[DecadeId, DecadeId, DecadeId]> = new Array(targets.length);
  divisionGroups.forEach((indices, div) => {
    const seq = buildDivisionDecadeSequence(div, indices.length, lockedPlan);
    indices.forEach((targetIdx, pos) => {
      decadesByIndex[targetIdx] = seq[pos];
    });
  });

  // Dynamic shortlist cap derived from lockedPlan.blocks minPool (no hard-coded 4 or 5)
  const maxBlockPool = Math.max(block1.minPool, block2.minPool, block3.minPool, 24);
  const shortlistCap = Math.min(48, Math.max(24, Math.ceil(maxBlockPool / 4)));

  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    const bIdx = target.batchIndex ?? Math.floor(i / perBatchSize);
    let batchUsedIds = batchUsedMap.get(bIdx);
    if (!batchUsedIds) {
      batchUsedIds = new Set<string>();
      batchUsedMap.set(bIdx, batchUsedIds);
    }

    const resolvedDiv: ExamDivision =
      target.division || decadeModeToDivision(target.decadeMode);

    const selected = selectExamPaper(
      context,
      {
        decadeMode: target.decadeMode,
        division: resolvedDiv,
        decadesOverride: decadesByIndex[i],
        examCenterCode: target.examCenterCode,
        examCenterName: target.examCenterName,
        markaz: target.markaz,
        marhala: target.marhala,
        paraGroup: target.paraGroup,
        examDate: options.examDate,
        verificationPolicy: options.verificationPolicy,
        enforcePageSpacing: true,
        enforceZeroPairOverlap: true,
        maxReuse: lockedPlan.options.maxReuse,
        batchUsedIds,
        candidateShortlistCap: shortlistCap,
        blockPlansByDecade,
        pageZoneUsage,
        segmentsMap,
        seed: baseSeed + i,
        batchId: options.batchId ? `${options.batchId}_b${bIdx + 1}` : undefined,
      },
      historyIndex
    );

    // Mandatory Policy v2.1 verification before accepting/exporting paper
    assertPaperFollowsThreeThirdsAndOrder(
      resolvedDiv,
      [
        selected.questions[0].online_page,
        selected.questions[1].online_page,
        selected.questions[2].online_page,
      ],
      segmentsMap
    );

    papers.push(selected);
    selected.questions.forEach((q) => {
      batchUsedIds!.add(`${q.surah_number}:${q.from_ayah}-${q.to_ayah}`);
      const bp = blockPlansByDecade[q.decade];
      const matchedZone = bp?.zones.find(
        (z) => q.start_line >= z.startLine && q.start_line <= z.endLine
      );
      const entry = pageZoneUsage.get(q.online_page) ?? {
        usedZones: new Set<string>(),
        count: 0,
      };
      entry.count += 1;
      if (matchedZone) entry.usedZones.add(matchedZone.id);
      pageZoneUsage.set(q.online_page, entry);
    });
    appendToHistoryIndex(historyIndex, selected.history_records);
  }

  return { papers, historyIndex };
}

/**
 * Generates a batch of Policy v2.0 papers while remaining compatible with callers
 * that pass BatchCenterTarget[] directly (enforcing |page_i - page_j| >= 2, 88:26 clamping, and zero pair-overlap).
 */
export function selectExamBatch(
  context: PolicyEngineContext,
  targets: BatchCenterTarget[],
  options: {
    examDate?: string;
    verificationPolicy?: VerificationPolicy;
    enforcePageSpacing?: boolean;
    enforceZeroPairOverlap?: boolean;
    maxReuse?: number;
    baseSeed?: number;
    batchId?: string;
    initialHistory?: QuestionHistoryRecord[];
  } = {}
): {
  papers: SelectedExamPaper[];
  historyIndex: HistoryIndex;
} {
  const historyIndex = buildHistoryIndex(
    options.initialHistory ? [...options.initialHistory] : []
  );
  const baseSeed = options.baseSeed ?? 1447;
  const papers: SelectedExamPaper[] = [];

  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    const selected = selectExamPaper(
      context,
      {
        decadeMode: target.decadeMode,
        division: target.division,
        examCenterCode: target.examCenterCode,
        examCenterName: target.examCenterName,
        markaz: target.markaz,
        marhala: target.marhala,
        paraGroup: target.paraGroup,
        examDate: options.examDate,
        verificationPolicy: options.verificationPolicy,
        enforcePageSpacing: options.enforcePageSpacing ?? true,
        enforceZeroPairOverlap: options.enforceZeroPairOverlap ?? true,
        maxReuse: options.maxReuse,
        seed: baseSeed + i,
        batchId: options.batchId,
      },
      historyIndex
    );

    papers.push(selected);
    appendToHistoryIndex(historyIndex, selected.history_records);
  }

  return { papers, historyIndex };
}
