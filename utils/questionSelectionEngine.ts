import {
  buildMushafIndex,
  calculateAyahRangeLines,
  getDecadeForJuz,
  getVerifiedPageRecord,
  type MushafIndex,
} from './mushafDataStore';
import {
  appendToHistoryIndex,
  buildHistoryIndex,
  rangeSignature,
  type HistoryIndex,
} from './historyService';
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
  examCenterCode?: string;
  examCenterName?: string;
  markaz?: string;
  marhala?: string;
  paraGroup?: string;
  examDate?: string;
  targetMinLines?: number;
  targetMaxLines?: number;
  /**
   * 'verified_only' enforces POLICY.md Section 5 (only verification_status === 'verified').
   * 'allow_sample' allows testing with sample datasets (still enforces all other Policy v1.0 rules).
   */
  verificationPolicy?: VerificationPolicy;
  /** Optional deterministic seed for reproducible selection */
  seed?: number;
  batchId?: string;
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
 * Builds all valid 10–12 line (configurable) Mushaf range candidates inside a given decade.
 */
export function buildDecadeCandidates(
  index: MushafIndex,
  mutashabihatDataset: MutashabihatDataset,
  targetDecade: DecadeId,
  options: {
    targetMinLines?: number;
    targetMaxLines?: number;
    verificationPolicy?: VerificationPolicy;
  } = {}
): RangeCandidate[] {
  const minLines = options.targetMinLines ?? 10;
  const maxLines = options.targetMaxLines ?? 12;
  const verificationPolicy = options.verificationPolicy ?? 'verified_only';

  // Index mutashabihat entries by surah:ayah
  const allMutByAyah = new Map<string, MutashabihatEntry[]>();
  const eligibleMutByAyah = new Map<string, MutashabihatEntry[]>();

  for (const entry of mutashabihatDataset.entries) {
    const key = `${entry.primary_surah}:${entry.primary_ayah}`;
    const allList = allMutByAyah.get(key) || [];
    allList.push(entry);
    allMutByAyah.set(key, allList);

    const verifiedOk =
      verificationPolicy === 'allow_sample' ||
      entry.verified === true ||
      entry.verification_status === 'verified';

    if (verifiedOk && isMutashabihatStrictlyInDecade(entry, targetDecade)) {
      const eList = eligibleMutByAyah.get(key) || [];
      eList.push(entry);
      eligibleMutByAyah.set(key, eList);
    }
  }

  const candidates: RangeCandidate[] = [];

  index.surahAyahs.forEach((ayahs, surahNumber) => {
    for (let i = 0; i < ayahs.length; i++) {
      const fromAyah = ayahs[i];

      for (let j = i; j < ayahs.length; j++) {
        const toAyah = ayahs[j];
        // Require contiguous ayah numbering
        if (j > i && ayahs[j] !== ayahs[j - 1] + 1) break;

        const metrics = calculateAyahRangeLines(index, surahNumber, fromAyah, toAyah);
        if (!metrics) break;

        if (metrics.decade !== targetDecade) continue;

        // Check every covered page belongs to the same decade and meets verification rules
        const pagesValid = metrics.pages_covered.every((pNum) => {
          const p = index.pagesByNumber.get(pNum);
          if (!p) return false;
          if ((p.decade || getDecadeForJuz(p.juz_number)) !== targetDecade) return false;
          return isPageEligible(index, pNum, verificationPolicy);
        });
        if (!pagesValid) continue;

        if (metrics.line_count > maxLines) {
          // Since adding more ayahs only increases or maintains line_count, stop extending from i
          break;
        }
        if (metrics.line_count < minLines) {
          continue;
        }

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

  // Lower score is better (less repetition)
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
  candidatesByDecade: Map<DecadeId, RangeCandidate[]>;
}

/**
 * Pre-computes all valid decade candidates once so generating 3,000 papers
 * executes in milliseconds without rebuilding candidate lists per paper.
 */
export function createPolicyEngineContext(
  mushafDataset: MushafDataset,
  mutashabihatDataset: MutashabihatDataset,
  options: {
    targetMinLines?: number;
    targetMaxLines?: number;
    verificationPolicy?: VerificationPolicy;
  } = {}
): PolicyEngineContext {
  const verificationPolicy = options.verificationPolicy ?? 'verified_only';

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

  const mushafIndex = buildMushafIndex(mushafDataset);
  const candidatesByDecade = new Map<DecadeId, RangeCandidate[]>();

  (['1-10', '11-20', '21-30'] as DecadeId[]).forEach((decade) => {
    candidatesByDecade.set(
      decade,
      buildDecadeCandidates(mushafIndex, mutashabihatDataset, decade, options)
    );
  });

  return {
    mushafIndex,
    mutashabihatDataset,
    candidatesByDecade,
  };
}

/**
 * Selects a 3-question exam paper strictly following POLICY.md (Version 1.0).
 */
export function selectExamPaper(
  context: PolicyEngineContext,
  options: ExamSelectionOptions,
  historyIndex: HistoryIndex = buildHistoryIndex([])
): SelectedExamPaper {
  const verificationPolicy = options.verificationPolicy ?? 'verified_only';
  const rng = createSeededRng(options.seed ?? 1447);
  const warnings: string[] = [];

  const q1Decade: DecadeId =
    options.decadeMode === 'all_three' ? '1-10' : options.decadeMode;
  const q2Decade: DecadeId =
    options.decadeMode === 'all_three' ? '11-20' : options.decadeMode;
  const q3Decade: DecadeId =
    options.decadeMode === 'all_three' ? '21-30' : options.decadeMode;

  const q1PoolAll = context.candidatesByDecade.get(q1Decade) || [];
  const q2PoolAll = context.candidatesByDecade.get(q2Decade) || [];
  const q3PoolAll = context.candidatesByDecade.get(q3Decade) || [];

  // Q1 (Easy): zero mutashabihat preferred; strictly avoid complex mutashabihat (difficulty >= 3)
  let q1Candidates = q1PoolAll.filter((c) => c.inDecadeMutashabihat.length === 0);
  if (q1Candidates.length === 0) {
    q1Candidates = q1PoolAll.filter((c) => !c.hasComplexMutashabihat);
    if (q1Candidates.length > 0) {
      warnings.push('Q1 fell back to mild mutashabihat (difficulty <= 2) due to limited sample pool.');
    }
  }
  if (q1Candidates.length === 0) {
    throw new PolicyEngineError(
      'NO_Q1_CANDIDATES',
      `No eligible Q1 (Easy, 10-12 lines) candidates found in decade ${q1Decade}.`
    );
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

  // Pre-compute repetition scores once and shortlist per region so 3,000-paper batches run fast
  // while preserving Start / Middle / End diversity.
  const rankPoolWithDiversity = (pool: RangeCandidate[], perRegionLimit = 8, totalCap = 24) => {
    const scored = pool.map((c) => ({
      c,
      rep: scoreCandidateRepetition(c, historyIndex, options.examCenterCode),
      jitter: rng() * 0.5,
    }));
    scored.sort((a, b) => a.rep + a.jitter - (b.rep + b.jitter));

    const regionCounts: Record<PageRegion, number> = { start: 0, middle: 0, end: 0 };
    const picked: Array<{ c: RangeCandidate; rep: number }> = [];
    const seen = new Set<string>();

    for (const item of scored) {
      const reg = item.c.metrics.start_region;
      if (regionCounts[reg] < perRegionLimit) {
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

  const q1Top = rankPoolWithDiversity(q1Candidates, 8, 24);
  const q2Top = rankPoolWithDiversity(q2Candidates, 7, 21);
  const q3Top = rankPoolWithDiversity(q3Candidates, 7, 21);

  let bestCombo: {
    q1: RangeCandidate;
    q2: RangeCandidate;
    q3: RangeCandidate;
    totalScore: number;
    q2Diff: DifficultyLevel;
    q3Diff: DifficultyLevel;
    diversityCount: number;
  } | null = null;

  for (const { c: q1, rep: rep1 } of q1Top) {
    for (const { c: q2, rep: rep2 } of q2Top) {
      if (rangesOverlap(q1, q2)) continue;
      const q2MutIds = new Set(q2.middleMutashabihat.map((m) => m.id));
      const q2Diff: DifficultyLevel = q2.difficulty === 'easy' ? 'medium' : q2.difficulty;

      for (const { c: q3, rep: rep3 } of q3Top) {
        if (rangesOverlap(q1, q3) || rangesOverlap(q2, q3)) continue;

        // Distinct mutashabihat from Q2 (POLICY.md Section 2)
        const sharesMutashabihat = q3.middleMutashabihat.some((m) =>
          q2MutIds.has(m.id)
        );
        if (sharesMutashabihat) continue;

        // Region diversity across Q1, Q2, Q3 (POLICY.md Section 4)
        const r1 = q1.metrics.start_region;
        const r2 = q2.metrics.start_region;
        const r3 = q3.metrics.start_region;
        const diversityCount = r1 === r2 && r2 === r3 ? 1 : r1 !== r2 && r2 !== r3 && r1 !== r3 ? 3 : 2;
        const diversityBonus = diversityCount === 3 ? -800 : diversityCount === 2 ? -200 : 0;

        // Difficulty balance: Q1 is 'easy'; Q2 & Q3 aim for complementary ('medium' + 'hard')
        const q3Diff: DifficultyLevel = q3.difficulty === 'easy' ? 'medium' : q3.difficulty;
        const isBalancedPair = q2Diff !== q3Diff;
        const balanceBonus = isBalancedPair ? -400 : 0;

        const totalScore = rep1 + rep2 + rep3 + diversityBonus + balanceBonus + rng() * 0.25;

        if (!bestCombo || totalScore < bestCombo.totalScore) {
          bestCombo = {
            q1,
            q2,
            q3,
            totalScore,
            q2Diff,
            q3Diff,
            diversityCount,
          };
        }
      }
    }
  }

  if (!bestCombo) {
    throw new PolicyEngineError(
      'NO_VALID_COMBINATION',
      `Could not find a non-overlapping Q1/Q2/Q3 combination with distinct Mutashabihat for decade mode "${options.decadeMode}".`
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

  const historyRecords = buildPaperHistoryRecords(questions, options);

  return {
    decade_mode: options.decadeMode,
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
}

/**
 * Generates an entire batch of Policy v1.0 papers (up to 3,000+),
 * continuously updating the HistoryIndex to minimize repetition across centers.
 */
export function selectExamBatch(
  context: PolicyEngineContext,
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
        examCenterCode: target.examCenterCode,
        examCenterName: target.examCenterName,
        markaz: target.markaz,
        marhala: target.marhala,
        paraGroup: target.paraGroup,
        examDate: options.examDate,
        verificationPolicy: options.verificationPolicy,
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
