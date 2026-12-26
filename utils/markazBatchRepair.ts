/**
 * Surgical, slot-level, 100% deterministic (Zero AI) repair engine for
 * Markaz-generated exam papers.
 *
 * - Fixes ONLY offending slot(s) (`Q1`, `Q2`, or `Q3`) while keeping healthy slots intact.
 * - Strictly honors all Policy v2.2 rules (10–12 Mushaf lines, Q1 lines 1–5,
 *   interior Mutashabihat on Q2/Q3, three-thirds ascending order, >= 2 page gap,
 *   distinctRegions >= 2, zero same-Markaz overlap when alternatives exist).
 * - Yellow repair enforces a STRICT non-regression guard: a Yellow paper is
 *   NEVER downgraded to Red.
 */
import type {
  DecadeId,
  DifficultyLevel,
  MutashabihatEntry,
  PageRegion,
} from './mushafTypes';
import {
  getFirstAyahLineOnPage,
  isValidQ1PageStart,
  paperHasSurahStart,
  type PolicyEngineContext,
  type RangeCandidate,
  type SelectedQuestionItem,
} from './questionSelectionEngine';
import {
  DEFAULT_ELIGIBLE_RANGE,
  type EligibleRangeConfig,
} from '../src/lib/examPreFlightEngine';
import {
  buildAllDivisionSegments,
  isPageInRanges,
} from '../src/lib/divisionSegments';
import { isAllowedQuestionStart } from './duplicateStartGuard';
import {
  getHafeziParaPage,
  getHafeziParaPageFromOnline,
  getVerifiedPageRecord,
} from './mushafDataStore';
import {
  auditMarkazPaper,
  buildPaperSignatureFromQuestions,
  canonicalMutashabihatGroupId,
  hasAnySpanOverlap,
  paraGroupToDivisionKey,
  spansOverlap,
  type ActiveGlobalIndex,
  type AyahSpanRef,
  type MarkazGeneratedPaper,
  type MarkazParaGroup,
} from './markazFairnessEngine';
import { emptyUsageStats, type QuestionUsageStats } from './questionUsageStatsStore';

export interface RepairOptions {
  paraGroup: MarkazParaGroup;
  markazId: string;
  usageStats?: QuestionUsageStats;
  globalIndex?: ActiveGlobalIndex;
  eligibleRange?: EligibleRangeConfig;
  mode: 'red' | 'yellow';
}

export interface BatchRepairSummary {
  papers: MarkazGeneratedPaper[];
  targetedCount: number;
  changedIndices: number[];
  fixedCount: number;
  remainingCount: number;
  unfixableIndices: number[];
  messageBn: string;
}

function getSlotDecades(mode: MarkazParaGroup): [DecadeId[], DecadeId[], DecadeId[]] {
  switch (mode) {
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
}

function buildPageFirstAyahMap(context: PolicyEngineContext): Map<number, number> {
  const map = new Map<number, number>();
  if (context.mushafIndex?.pagesByNumber) {
    for (const [pNum, page] of context.mushafIndex.pagesByNumber.entries()) {
      map.set(pNum, getFirstAyahLineOnPage(page));
    }
  }
  return map;
}

function buildSelectedItemFromCandidate(
  slotIdx: 0 | 1 | 2,
  candidate: RangeCandidate,
  chosenMut: MutashabihatEntry | null
): SelectedQuestionItem {
  const role = slotIdx === 0 ? 'Q1_EASY' : slotIdx === 1 ? 'Q2_MUTASHABIHAT' : 'Q3_BALANCED';
  const m = candidate.metrics;
  const vStart = getVerifiedPageRecord(m.start_page);
  const vEnd = getVerifiedPageRecord(m.end_page);
  const difficulty: DifficultyLevel =
    slotIdx === 0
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
    print_page: m.start_print_page ?? vStart?.print_page,
    end_print_page: m.end_print_page ?? vEnd?.print_page,
    start_line: m.start_line,
    end_line: m.end_line,
    line_count: m.line_count,
    start_region: m.start_region,
    juz_number: m.juz_number,
    decade: m.decade,
    crosses_page: m.crosses_page,
    difficulty,
    mutashabihat: slotIdx === 0 ? [] : chosenMut ? [chosenMut] : [],
    verification_status: candidate.verification_status,
  };
}

function collectOtherBatchState(allPapers: MarkazGeneratedPaper[], skipIdx: number) {
  const usedRanges = new Set<string>();
  const usedSpans: AyahSpanRef[] = [];
  const usedMuts = new Set<string>();
  const usedGroups = new Set<string>();
  const usedSignatures = new Set<string>();
  const prevNextRanges = new Set<string>();
  const rangeCounts = new Map<string, number>();

  for (let i = 0; i < allPapers.length; i++) {
    if (i === skipIdx) continue;
    const p = allPapers[i];
    const isNeighbor = Math.abs(i - skipIdx) === 1;
    usedSignatures.add(buildPaperSignatureFromQuestions(p.selected.questions));
    for (const q of p.selected.questions) {
      const k = `${q.surah_number}:${q.from_ayah}-${q.to_ayah}`;
      usedRanges.add(k);
      usedSpans.push({ surah_number: q.surah_number, from_ayah: q.from_ayah, to_ayah: q.to_ayah });
      rangeCounts.set(k, (rangeCounts.get(k) ?? 0) + 1);
      if (isNeighbor) prevNextRanges.add(k);
    }
    for (const mId of p.audit.chosenMutashabihatIds) usedMuts.add(mId);
    for (const gId of p.audit.chosenCanonicalGroupIds) usedGroups.add(gId);
  }

  return { usedRanges, usedSpans, usedMuts, usedGroups, usedSignatures, prevNextRanges, rangeCounts };
}

function isGlobalShifted12(c: RangeCandidate, globalIndex?: ActiveGlobalIndex): boolean {
  if (!globalIndex) return false;
  if (globalIndex.exactRanges.has(c.id)) return false;
  const spans = globalIndex.spansBySurah.get(c.surah_number);
  if (!spans || spans.length === 0) return false;
  const overlapping = spans.filter((s) => spansOverlap(c, s));
  if (overlapping.length === 0) return false;
  return overlapping.every((s) => {
    const distinct = s.from_ayah !== c.from_ayah || s.to_ayah !== c.to_ayah;
    if (!distinct) return false;
    if (s.online_page > 0 && s.start_line > 0) {
      const delta = (c.metrics.start_page - s.online_page) * 15 + (c.metrics.start_line - s.start_line);
      return Math.abs(delta) >= 1 && Math.abs(delta) <= 2;
    }
    const aDelta = Math.abs(c.from_ayah - s.from_ayah);
    return aDelta >= 1 && aDelta <= 2;
  });
}

function detectOffendingSlots(
  paper: MarkazGeneratedPaper,
  otherState: ReturnType<typeof collectOtherBatchState>,
  globalIndex: ActiveGlobalIndex | undefined,
  pageFirstAyahLines: Map<number, number>,
  mode: 'red' | 'yellow'
): Array<0 | 1 | 2> {
  const [q1, q2, q3] = paper.selected.questions;
  const qs = [q1, q2, q3];
  const hasSurahStart = paperHasSurahStart(qs);
  const offending = new Set<0 | 1 | 2>();

  qs.forEach((q, idx) => {
    const sIdx = idx as 0 | 1 | 2;
    const key = `${q.surah_number}:${q.from_ayah}-${q.to_ayah}`;
    if (q.line_count < 10 || q.line_count > 12) offending.add(sIdx);
    if (otherState.usedRanges.has(key) || hasAnySpanOverlap(q, otherState.usedSpans)) {
      offending.add(sIdx);
    }
    if (sIdx === 0) {
      const fl = pageFirstAyahLines.get(q.online_page) ?? 1;
      if (
        !hasSurahStart &&
        !isValidQ1PageStart(q.start_line, fl, { allowStartRegionFallback: true })
      ) {
        offending.add(0);
      }
    } else {
      const strictMuts = q.mutashabihat.filter(
        (m) => m.primary_ayah > q.from_ayah && m.primary_ayah < q.to_ayah
      );
      if (strictMuts.length === 0) offending.add(sIdx);
      if (
        strictMuts.some(
          (m) =>
            otherState.usedMuts.has(m.id) ||
            otherState.usedGroups.has(canonicalMutashabihatGroupId(m))
        )
      ) {
        offending.add(sIdx);
      }
    }
  });

  if (q2.online_page - q1.online_page < 2) {
    offending.add(0);
    offending.add(1);
  }
  if (q3.online_page - q2.online_page < 2) {
    offending.add(1);
    offending.add(2);
  }

  const regions = new Set(qs.map((q) => q.start_region));
  if (regions.size === 1) {
    offending.add(2);
    offending.add(1);
  } else if (mode === 'yellow' && regions.size === 2) {
    if (q2.start_region === q1.start_region) offending.add(1);
    else offending.add(2);
  }

  if (mode === 'yellow') {
    // Only treat hard+hard (or easy+easy) as Yellow difficulty offenders; medium+medium is a neutral info note
    if (q2.difficulty === q3.difficulty && q2.difficulty !== 'medium') {
      offending.add(2);
      offending.add(1);
    }
    if (globalIndex) {
      qs.forEach((q, idx) => {
        const key = `${q.surah_number}:${q.from_ayah}-${q.to_ayah}`;
        if (globalIndex.exactRanges.has(key)) {
          offending.add(idx as 0 | 1 | 2);
          return;
        }
        const surahSpans = globalIndex.spansBySurah.get(q.surah_number);
        const overlapping = surahSpans ? surahSpans.filter((s) => spansOverlap(q, s)) : [];
        if (overlapping.length > 0) {
          const allShifted12 = overlapping.every((s) => {
            const distinct = s.from_ayah !== q.from_ayah || s.to_ayah !== q.to_ayah;
            if (!distinct) return false;
            if (s.online_page > 0 && s.start_line > 0) {
              const delta = (q.online_page - s.online_page) * 15 + (q.start_line - s.start_line);
              return Math.abs(delta) >= 1 && Math.abs(delta) <= 2;
            }
            const aDelta = Math.abs(q.from_ayah - s.from_ayah);
            return aDelta >= 1 && aDelta <= 2;
          });
          // Only flag overlaps >2 lines; valid 1–2 line shifted variants stay Green + info badge
          if (!allShifted12) {
            offending.add(idx as 0 | 1 | 2);
          }
        }
      });
    }
  }

  if (offending.size === 0) return [2, 1, 0];
  // Fix offending slots in priority order: Q3, Q2, Q1
  return Array.from(offending).sort((a, b) => b - a);
}

function scorePaperAudit(p: MarkazGeneratedPaper): number {
  const statusScore = p.audit.status === 'green' ? 0 : p.audit.status === 'yellow' ? 100 : 10000;
  return statusScore + p.audit.hardErrors.length * 1000 + p.audit.softWarnings.length * 10;
}

/**
 * Surgically swaps offending slot(s) of a single paper while keeping healthy slots intact.
 * Returns null if no strictly better candidate exists (preserving non-regression guarantee).
 */
export function repairSingleMarkazPaper(
  context: PolicyEngineContext,
  targetPaper: MarkazGeneratedPaper,
  allPapers: MarkazGeneratedPaper[],
  paperIndex: number,
  options: RepairOptions
): MarkazGeneratedPaper | null {
  const usageStats = options.usageStats ?? emptyUsageStats();
  const divisionKey = paraGroupToDivisionKey(options.paraGroup);
  const segmentsMap = buildAllDivisionSegments(options.eligibleRange ?? DEFAULT_ELIGIBLE_RANGE);
  const seg = segmentsMap[divisionKey];
  const pageFirstAyahLines = buildPageFirstAyahMap(context);
  const slotDecades = getSlotDecades(options.paraGroup);
  const slotRanges = [seg.q1Ranges, seg.q2Ranges, seg.q3Ranges] as const;

  const otherState = collectOtherBatchState(allPapers, paperIndex);
  const offendingSlots = detectOffendingSlots(
    targetPaper,
    otherState,
    options.globalIndex,
    pageFirstAyahLines,
    options.mode
  );

  const origScore = scorePaperAudit(targetPaper);
  let bestCandidate: MarkazGeneratedPaper | null = null;
  let bestScore = origScore;

  const trySwapSlot = (
    basePaper: MarkazGeneratedPaper,
    slotIdx: 0 | 1 | 2,
    forceStrictQ1PageStart = false
  ): MarkazGeneratedPaper | null => {
    const qs = basePaper.selected.questions;
    const otherInPaper = qs.filter((_, i) => i !== slotIdx);
    const otherMutIds = new Set<string>();
    const otherGroupIds = new Set<string>();
    for (const oq of otherInPaper) {
      for (const m of oq.mutashabihat) {
        otherMutIds.add(m.id);
        otherGroupIds.add(canonicalMutashabihatGroupId(m));
      }
    }

    const pool: RangeCandidate[] = [];
    for (const d of slotDecades[slotIdx]) {
      for (const c of context.candidatesByDecade.get(d) || []) {
        if (c.metrics.line_count < 10 || c.metrics.line_count > 12) continue;
        if (!isAllowedQuestionStart(c.surah_number, c.from_ayah)) continue;
        if (!isPageInRanges(c.metrics.start_page, slotRanges[slotIdx])) continue;

        if (slotIdx === 0) {
          if (c.hasComplexMutashabihat) continue;
          const fl = pageFirstAyahLines.get(c.metrics.start_page) ?? 1;
          const exemptBySurahStart =
            !forceStrictQ1PageStart &&
            (c.from_ayah === 1 || qs[1].from_ayah === 1 || qs[2].from_ayah === 1);
          if (
            !exemptBySurahStart &&
            !isValidQ1PageStart(c.metrics.start_line, fl, { allowStartRegionFallback: true })
          ) {
            continue;
          }
          if (qs[1].online_page - c.metrics.start_page < 2) continue;
        } else if (slotIdx === 1) {
          if (c.metrics.start_page - qs[0].online_page < 2) continue;
          if (qs[2].online_page - c.metrics.start_page < 2) continue;
        } else {
          if (c.metrics.start_page - qs[1].online_page < 2) continue;
        }

        if (otherInPaper.some((oq) => spansOverlap(c, oq))) continue;

        let chosenMut: MutashabihatEntry | null = null;
        if (slotIdx > 0) {
          const validMuts = c.middleMutashabihat.filter(
            (m) =>
              m.primary_ayah > c.from_ayah &&
              m.primary_ayah < c.to_ayah &&
              !otherMutIds.has(m.id) &&
              !otherGroupIds.has(canonicalMutashabihatGroupId(m))
          );
          if (validMuts.length === 0) continue;
          validMuts.sort((a, b) => {
            const aBatch =
              otherState.usedMuts.has(a.id) ||
              otherState.usedGroups.has(canonicalMutashabihatGroupId(a))
                ? 1
                : 0;
            const bBatch =
              otherState.usedMuts.has(b.id) ||
              otherState.usedGroups.has(canonicalMutashabihatGroupId(b))
                ? 1
                : 0;
            if (aBatch !== bBatch) return aBatch - bBatch;
            const aGlob = usageStats.mutashabihat[a.id]?.totalCount ?? 0;
            const bGlob = usageStats.mutashabihat[b.id]?.totalCount ?? 0;
            return aGlob - bGlob;
          });
          chosenMut = validMuts[0];
        }

        void chosenMut;
        pool.push(c);
      }
    }

    if (pool.length === 0) return null;

    // Collect intra-Markaz same-slot page & Para distribution + immediate neighbors
    const otherSlotPages: number[] = [];
    const otherSlotParaCounts = new Map<number, number>();
    for (let j = 0; j < allPapers.length; j++) {
      if (j === paperIndex) continue;
      const q = allPapers[j]?.selected.questions[slotIdx];
      if (!q) continue;
      const op = q.online_page;
      otherSlotPages.push(op);
      const pp = q.print_page ?? op + 1;
      const para =
        getHafeziParaPage(pp)?.para ?? getHafeziParaPageFromOnline(op)?.para ?? 0;
      if (para > 0) {
        otherSlotParaCounts.set(para, (otherSlotParaCounts.get(para) ?? 0) + 1);
      }
    }
    const neighborPages: number[] = [];
    if (paperIndex > 0 && allPapers[paperIndex - 1]) {
      neighborPages.push(allPapers[paperIndex - 1].selected.questions[slotIdx].online_page);
    }
    if (paperIndex + 1 < allPapers.length && allPapers[paperIndex + 1]) {
      neighborPages.push(allPapers[paperIndex + 1].selected.questions[slotIdx].online_page);
    }
    const getCandPara = (c: RangeCandidate): number => {
      const pp = c.metrics.start_page + 1;
      return (
        getHafeziParaPage(pp)?.para ??
        getHafeziParaPageFromOnline(c.metrics.start_page)?.para ??
        0
      );
    };
    const isNearNeighbor = (page: number): number =>
      neighborPages.some((np) => Math.abs(page - np) <= 2) ? 1 : 0;
    const minDistToUsedSlot = (page: number): number => {
      if (otherSlotPages.length === 0) return 999;
      let min = Infinity;
      for (let k = 0; k < otherSlotPages.length; k++) {
        const d = Math.abs(page - otherSlotPages[k]);
        if (d < min) min = d;
      }
      return min;
    };

    // Sort candidates: Tier 1 (unused batch & global) -> Tier 2 (1-2 line shifted) -> Tier 3 (least-used)
    pool.sort((a, b) => {
      const aIntra = otherState.usedRanges.has(a.id) || hasAnySpanOverlap(a, otherState.usedSpans) ? 1 : 0;
      const bIntra = otherState.usedRanges.has(b.id) || hasAnySpanOverlap(b, otherState.usedSpans) ? 1 : 0;
      if (aIntra !== bIntra) return aIntra - bIntra;

      const aConsec = otherState.prevNextRanges.has(a.id) ? 1 : 0;
      const bConsec = otherState.prevNextRanges.has(b.id) ? 1 : 0;
      if (aConsec !== bConsec) return aConsec - bConsec;

      if (options.globalIndex) {
        const aExact = options.globalIndex.exactRanges.has(a.id) ? 1 : 0;
        const bExact = options.globalIndex.exactRanges.has(b.id) ? 1 : 0;
        const aShift = isGlobalShifted12(a, options.globalIndex) ? 1 : 0;
        const bShift = isGlobalShifted12(b, options.globalIndex) ? 1 : 0;
        const aSpans = options.globalIndex.spansBySurah.get(a.surah_number);
        const bSpans = options.globalIndex.spansBySurah.get(b.surah_number);
        const aOv = aSpans && aSpans.some((s) => spansOverlap(a, s)) ? 1 : 0;
        const bOv = bSpans && bSpans.some((s) => spansOverlap(b, s)) ? 1 : 0;
        const aTier = !aExact && !aOv ? 0 : aShift ? 1 : 2;
        const bTier = !bExact && !bOv ? 0 : bShift ? 1 : 2;
        if (aTier !== bTier) return aTier - bTier;
      }

      const aCnt = otherState.rangeCounts.get(a.id) ?? 0;
      const bCnt = otherState.rangeCounts.get(b.id) ?? 0;
      if (aCnt !== bCnt) return aCnt - bCnt;

      const otherRegs = new Set<PageRegion>(otherInPaper.map((oq) => oq.start_region));
      const aNewReg = otherRegs.has(a.metrics.start_region) ? 1 : 0;
      const bNewReg = otherRegs.has(b.metrics.start_region) ? 1 : 0;
      if (aNewReg !== bNewReg) return aNewReg - bNewReg;

      // Soft anti-cluster alignment: avoid immediate neighbors, balance Para share, maximize slot page gap
      const aNear = isNearNeighbor(a.metrics.start_page);
      const bNear = isNearNeighbor(b.metrics.start_page);
      if (aNear !== bNear) return aNear - bNear;

      const aPara = otherSlotParaCounts.get(getCandPara(a)) ?? 0;
      const bPara = otherSlotParaCounts.get(getCandPara(b)) ?? 0;
      if (aPara !== bPara) return aPara - bPara;

      const aDist = minDistToUsedSlot(a.metrics.start_page);
      const bDist = minDistToUsedSlot(b.metrics.start_page);
      if (aDist !== bDist) return bDist - aDist;

      return (usageStats.ranges[a.id]?.totalCount ?? 0) - (usageStats.ranges[b.id]?.totalCount ?? 0);
    });

    const evalCap = Math.min(pool.length, 40);
    let localBest: MarkazGeneratedPaper | null = null;
    let localBestScore = scorePaperAudit(basePaper);

    for (let i = 0; i < evalCap; i++) {
      const c = pool[i];
      let chosenMut: MutashabihatEntry | null = null;
      if (slotIdx > 0) {
        const validMuts = c.middleMutashabihat.filter(
          (m) =>
            m.primary_ayah > c.from_ayah &&
            m.primary_ayah < c.to_ayah &&
            !otherMutIds.has(m.id) &&
            !otherGroupIds.has(canonicalMutashabihatGroupId(m))
        );
        if (validMuts.length === 0) continue;
        validMuts.sort((a, b) => {
          const aUsed =
            otherState.usedMuts.has(a.id) ||
            otherState.usedGroups.has(canonicalMutashabihatGroupId(a))
              ? 1
              : 0;
          const bUsed =
            otherState.usedMuts.has(b.id) ||
            otherState.usedGroups.has(canonicalMutashabihatGroupId(b))
              ? 1
              : 0;
          if (aUsed !== bUsed) return aUsed - bUsed;
          return (usageStats.mutashabihat[a.id]?.totalCount ?? 0) - (usageStats.mutashabihat[b.id]?.totalCount ?? 0);
        });
        chosenMut = validMuts[0];
      }

      const nextQs: [SelectedQuestionItem, SelectedQuestionItem, SelectedQuestionItem] = [
        slotIdx === 0 ? buildSelectedItemFromCandidate(0, c, null) : qs[0],
        slotIdx === 1 ? buildSelectedItemFromCandidate(1, c, chosenMut) : qs[1],
        slotIdx === 2 ? buildSelectedItemFromCandidate(2, c, chosenMut) : qs[2],
      ];

      const sig = buildPaperSignatureFromQuestions(nextQs);
      if (otherState.usedSignatures.has(sig)) continue;
      if (options.globalIndex && options.globalIndex.paperSignatures.has(sig)) continue;

      const regionsUsed = Array.from(new Set<PageRegion>(nextQs.map((q) => q.start_region)));
      const nextSelected = {
        ...basePaper.selected,
        questions: nextQs,
        region_diversity_count: regionsUsed.length,
        regions_used: regionsUsed,
        difficulty_profile: [nextQs[0].difficulty, nextQs[1].difficulty, nextQs[2].difficulty] as [
          DifficultyLevel,
          DifficultyLevel,
          DifficultyLevel,
        ],
      };

      const nextAudit = auditMarkazPaper(
        nextSelected,
        usageStats,
        otherState.usedRanges,
        otherState.usedMuts,
        basePaper.audit.attempts + 1,
        {
          division: divisionKey,
          segmentsMap,
          pageFirstAyahLines,
          usedSpansInMarkazBefore: otherState.usedSpans,
          usedGroupsInMarkazBefore: otherState.usedGroups,
          allowQ1StartRegionFallback: true,
          globalIndex: options.globalIndex,
          currentMarkazId: options.markazId,
        }
      );
      nextSelected.warnings = [...nextAudit.hardErrors, ...nextAudit.softWarnings];

      const candidatePaper: MarkazGeneratedPaper = {
        ...basePaper,
        selected: nextSelected,
        audit: nextAudit,
        usageRef: {
          rangeKeys: nextQs.map((q) => `${q.surah_number}:${q.from_ayah}-${q.to_ayah}`),
          mutashabihatIds: nextAudit.chosenMutashabihatIds,
        },
      };

      const score = scorePaperAudit(candidatePaper);
      // STRICT non-regression guard for Yellow mode: NEVER allow turning Yellow into Red!
      if (options.mode === 'yellow' && candidatePaper.audit.status === 'red') continue;

      if (score < localBestScore || (forceStrictQ1PageStart && localBest === null)) {
        localBest = candidatePaper;
        localBestScore = score;
        if (!forceStrictQ1PageStart && candidatePaper.audit.status === 'green') return localBest;
      }
    }

    return localBest;
  };

  // Pass 1: try fixing single offending slots sequentially
  let working = targetPaper;
  for (const sIdx of offendingSlots) {
    const improved = trySwapSlot(working, sIdx);
    if (improved) {
      working = improved;
      const sc = scorePaperAudit(working);
      if (sc < bestScore) {
        bestCandidate = working;
        bestScore = sc;
      }
      if (working.audit.status === 'green') return working;
    }
  }

  // Pass 2: Safety net — if swapping Q2/Q3 removed the paper's only Surah-start (`from_ayah === 1`)
  // and left a non-page-start Q1 violated, repair Q1 too so repair never leaks a Red Q1 violation.
  const wQs = working.selected.questions;
  const wQ1Fl = pageFirstAyahLines.get(wQs[0].online_page) ?? 1;
  if (
    !paperHasSurahStart(wQs) &&
    !isValidQ1PageStart(wQs[0].start_line, wQ1Fl, { allowStartRegionFallback: true })
  ) {
    const fixedQ1 = trySwapSlot(working, 0, true);
    if (fixedQ1) {
      const sc = scorePaperAudit(fixedQ1);
      if (sc < bestScore) {
        bestCandidate = fixedQ1;
        bestScore = sc;
      }
    }
  } else if (
    options.mode === 'red' &&
    bestCandidate === null &&
    offendingSlots.some((s) => s > 0) &&
    !isValidQ1PageStart(wQs[0].start_line, wQ1Fl, { allowStartRegionFallback: true })
  ) {
    // Pass 2b: Q1 was only exempted by the colliding Q2/Q3's Ayah-1 start.
    // Force Q1 back to a valid page-start first, then repair the colliding Q2/Q3 slot(s).
    const q1First = trySwapSlot(working, 0, true);
    if (q1First) {
      let combo = q1First;
      for (const sIdx of offendingSlots) {
        if (sIdx === 0) continue;
        const fixedSlot = trySwapSlot(combo, sIdx);
        if (fixedSlot) combo = fixedSlot;
      }
      const sc = scorePaperAudit(combo);
      if (sc < bestScore) {
        bestCandidate = combo;
        bestScore = sc;
      }
    }
  }

  return bestCandidate;
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
const bn = (n: number) => String(n).replace(/\d/g, (d) => BN_DIGITS[Number(d)]);

export function repairAllRedPapers(
  context: PolicyEngineContext,
  papers: MarkazGeneratedPaper[],
  options: Omit<RepairOptions, 'mode'>
): BatchRepairSummary {
  const next = [...papers];
  const redIndices = papers
    .map((p, i) => (p.audit.status === 'red' ? i : -1))
    .filter((i) => i >= 0);

  const changedIndices: number[] = [];
  const unfixableIndices: number[] = [];
  let fixedCount = 0;

  for (const idx of redIndices) {
    const repaired = repairSingleMarkazPaper(context, next[idx], next, idx, {
      ...options,
      mode: 'red',
    });
    if (repaired) {
      next[idx] = repaired;
      changedIndices.push(idx);
      if (repaired.audit.status !== 'red') fixedCount++;
      else unfixableIndices.push(idx);
    } else {
      unfixableIndices.push(idx);
    }
  }

  const remainingCount = redIndices.length - fixedCount;
  const messageBn =
    redIndices.length === 0
      ? 'বর্তমান ব্যাচে কোনো লাল (Red) প্রশ্নপত্র নেই।'
      : remainingCount === 0
        ? `${bn(redIndices.length)}টি লাল প্রশ্নপত্রের সবগুলোই সফলভাবে সংশোধিত হয়েছে।`
        : `${bn(redIndices.length)}টি লালের মধ্যে ${bn(fixedCount)}টি সংশোধিত হয়েছে; বাকি ${bn(remainingCount)}টি পুল সীমার কারণে ইউনিক করা সম্ভব হয়নি।`;

  return {
    papers: next,
    targetedCount: redIndices.length,
    changedIndices,
    fixedCount,
    remainingCount,
    unfixableIndices,
    messageBn,
  };
}

export function repairAllYellowPapers(
  context: PolicyEngineContext,
  papers: MarkazGeneratedPaper[],
  options: Omit<RepairOptions, 'mode'>
): BatchRepairSummary {
  const next = [...papers];
  const yellowIndices = papers
    .map((p, i) => (p.audit.status === 'yellow' ? i : -1))
    .filter((i) => i >= 0);

  const changedIndices: number[] = [];
  const unfixableIndices: number[] = [];
  let fixedCount = 0;

  for (const idx of yellowIndices) {
    const original = next[idx];
    const repaired = repairSingleMarkazPaper(context, original, next, idx, {
      ...options,
      mode: 'yellow',
    });
    // Strict non-regression guard: never accept a Red replacement
    if (repaired && repaired.audit.status !== 'red') {
      next[idx] = repaired;
      changedIndices.push(idx);
      if (repaired.audit.status === 'green') fixedCount++;
      else unfixableIndices.push(idx);
    } else {
      unfixableIndices.push(idx);
    }
  }

  const remainingCount = yellowIndices.length - fixedCount;
  const messageBn =
    yellowIndices.length === 0
      ? 'বর্তমান ব্যাচে কোনো হলুদ (Yellow) প্রশ্নপত্র নেই।'
      : remainingCount === 0
        ? `${bn(yellowIndices.length)}টি হলুদ প্রশ্নপত্রের সবগুলোই সবুজ (Green) হয়েছে।`
        : `${bn(yellowIndices.length)}টি হলুদের মধ্যে ${bn(fixedCount)}টি সবুজ হয়েছে; ${bn(remainingCount)}টি সর্বোত্তম বিকল্প না থাকায় হলুদ রাখা হয়েছে।`;

  return {
    papers: next,
    targetedCount: yellowIndices.length,
    changedIndices,
    fixedCount,
    remainingCount,
    unfixableIndices,
    messageBn,
  };
}
