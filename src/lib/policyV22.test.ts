import { describe, expect, it } from 'vitest';
import {
  assertValidQ1PageStart,
  createPolicyEngineContext,
  getFirstAyahLineOnPage,
  isValidQ1PageStart,
  selectExamPaper,
} from '../../utils/questionSelectionEngine';
import {
  buildActiveUsageIndex,
  canonicalPairKey,
  rangeSignature,
  slotKey,
} from '../../utils/historyService';
import type { MushafDataset, MutashabihatDataset } from '../../utils/mushafTypes';

function makeThreePageFixture(): {
  mushaf: MushafDataset;
  mutashabihat: MutashabihatDataset;
} {
  // Page 15: normal page (text starts at Line 1) — Q1 slot at (page 15, line 1)
  const page15Lines = Array.from({ length: 15 }, (_, idx) => {
    const ln = idx + 1;
    const ayah = ln <= 10 ? 100 : 101;
    return {
      line_number: ln,
      line_type: 'text' as const,
      segments: [{ surah_number: 2, ayah_number: ayah }],
    };
  });

  // Page 20: Surah-opening page (Line 1 surah_header, Line 2 bismillah, text starts at Line 3)
  const page20Lines = Array.from({ length: 15 }, (_, idx) => {
    const ln = idx + 1;
    if (ln === 1) {
      return { line_number: 1, line_type: 'surah_header' as const, segments: [] };
    }
    if (ln === 2) {
      return { line_number: 2, line_type: 'bismillah' as const, segments: [] };
    }
    const ayah = ln <= 12 ? 1 : 2;
    return {
      line_number: ln,
      line_type: 'text' as const,
      segments: [{ surah_number: 3, ayah_number: ayah }],
    };
  });

  // Page 30: Q2 mutashabihat in middle region (Lines 6-15, ayah 20..22 -> mutashabihat on 21)
  const page30Lines = Array.from({ length: 15 }, (_, idx) => {
    const ln = idx + 1;
    const ayah = ln <= 5 ? 19 : ln <= 7 ? 20 : ln <= 11 ? 21 : 22;
    return {
      line_number: ln,
      line_type: 'text' as const,
      segments: [{ surah_number: 4, ayah_number: ayah }],
    };
  });

  // Page 45: Lines 1-10 are Surah 5 ayah 29 (Wait: 10 lines -> instead split as 29=1..6, 30=7..13, 31=14..15
  // and keep a single Q3 range on lines 11-15 via ayah 30 starting at 11? Simplest: make ayah 29 lines 1-6,
  // ayah 30 lines 7-13, so 29-30 is 13 lines > 12 -> NOT a valid Q1 candidate!)
  const page45Lines = Array.from({ length: 15 }, (_, idx) => {
    const ln = idx + 1;
    const ayah = ln <= 6 ? 29 : ln <= 13 ? 30 : 31;
    return {
      line_number: ln,
      line_type: 'text' as const,
      segments: [{ surah_number: 5, ayah_number: ayah }],
    };
  });

  const page46Lines = Array.from({ length: 15 }, (_, idx) => {
    const ln = idx + 1;
    const ayah = ln <= 1 ? 31 : ln <= 3 ? 32 : 33;
    return {
      line_number: ln,
      line_type: 'text' as const,
      segments: [{ surah_number: 5, ayah_number: ayah }],
    };
  });

  const mushaf: MushafDataset = {
    version: 'test-v22',
    script: 'indopak-15-line',
    verified: true,
    pages: [
      { page_number: 15, print_page: 16, juz_number: 1, decade: '1-10', verification_status: 'verified', lines: page15Lines },
      { page_number: 20, print_page: 21, juz_number: 2, decade: '1-10', verification_status: 'verified', lines: page20Lines },
      { page_number: 30, print_page: 31, juz_number: 3, decade: '1-10', verification_status: 'verified', lines: page30Lines },
      { page_number: 45, print_page: 46, juz_number: 4, decade: '1-10', verification_status: 'verified', lines: page45Lines },
      { page_number: 46, print_page: 47, juz_number: 4, decade: '1-10', verification_status: 'verified', lines: page46Lines },
    ],
  };

  const mutashabihat: MutashabihatDataset = {
    version: 'test-v22',
    verified: true,
    entries: [
      {
        id: 'mut_q2',
        primary_surah: 4,
        primary_ayah: 21,
        juz_number: 3,
        decade: '1-10',
        type: 'different_surah',
        difficulty: 3,
        verified: true,
        verification_status: 'verified',
        references: [{ surah_number: 2, ayah_number: 150, juz_number: 2 }],
      },
      {
        id: 'mut_q3',
        primary_surah: 5,
        primary_ayah: 31,
        juz_number: 4,
        decade: '1-10',
        type: 'same_surah',
        difficulty: 4,
        verified: true,
        verification_status: 'verified',
        references: [{ surah_number: 5, ayah_number: 10, juz_number: 4 }],
      },
      {
        id: 'mut_p46_block_q1',
        primary_surah: 5,
        primary_ayah: 33,
        juz_number: 4,
        decade: '1-10',
        type: 'same_surah',
        difficulty: 4,
        verified: true,
        verification_status: 'verified',
        references: [{ surah_number: 5, ayah_number: 12, juz_number: 4 }],
      },
    ],
  };

  return { mushaf, mutashabihat };
}

describe('Policy v2.2: Q1 Page-Start Rule & Delete/Reclaim Lifecycle', () => {
  it('enforces Q1 starting at Line 1 (or first ayah after Surah header/Bismillah) and rejects Lines 6–15', () => {
    const { mushaf } = makeThreePageFixture();

    // Normal page: first ayah starts at Line 1
    const normalFirstLine = getFirstAyahLineOnPage(mushaf.pages[0]);
    expect(normalFirstLine).toBe(1);
    expect(isValidQ1PageStart(1, normalFirstLine)).toBe(true);
    expect(isValidQ1PageStart(2, normalFirstLine)).toBe(false);
    expect(isValidQ1PageStart(2, normalFirstLine, { allowStartRegionFallback: true })).toBe(true);
    expect(isValidQ1PageStart(5, normalFirstLine, { allowStartRegionFallback: true })).toBe(true);

    // Surah header + Bismillah occupy Lines 1–2 -> first ayah line is Line 3
    const headerFirstLine = getFirstAyahLineOnPage(mushaf.pages[1]);
    expect(headerFirstLine).toBe(3);
    expect(isValidQ1PageStart(3, headerFirstLine)).toBe(true);
    expect(isValidQ1PageStart(4, headerFirstLine)).toBe(false);
    expect(() => assertValidQ1PageStart(4, headerFirstLine)).toThrow(/Q1_PAGE_START_VIOLATION/);

    // Lines 6–15 are ALWAYS forbidden for Q1, even when fallback is allowed
    for (let ln = 6; ln <= 15; ln++) {
      expect(isValidQ1PageStart(ln, 1, { allowStartRegionFallback: true })).toBe(false);
      expect(() =>
        assertValidQ1PageStart(ln, 1, { allowStartRegionFallback: true })
      ).toThrow(/Q1_PAGE_START_VIOLATION/);
    }
  });

  it('selects Q1 at page start (Line 1 or post-header Line 3) and prefers Middle/End regions for Q2/Q3', () => {
    const { mushaf, mutashabihat } = makeThreePageFixture();
    const ctx = createPolicyEngineContext(mushaf, mutashabihat, {
      verificationPolicy: 'verified_only',
      enforceCanonicalBoundaries: false,
    });

    const paper = selectExamPaper(ctx, {
      decadeMode: '1-10',
      verificationPolicy: 'verified_only',
      batchId: 'batch_v22_check',
      paperId: 'paper_v22_1',
    });

    const [q1, q2, q3] = paper.questions;
    const pageMeta = mushaf.pages.find((p) => p.page_number === q1.online_page);
    expect(q1.start_line).toBe(getFirstAyahLineOnPage(pageMeta));
    expect(q1.start_region).toBe('start');
    expect(['middle', 'end']).toContain(q2.start_region);
    expect(['middle', 'end']).toContain(q3.start_region);
  });

  it('reclaims slot (page 15, line 1), batch lock, and pair-overlaps immediately upon deletion', () => {
    const { mushaf, mutashabihat } = makeThreePageFixture();
    // Keep only page 15 as a valid Q1 page so (15, line 1) is guaranteed to be chosen
    const focusedMushaf: MushafDataset = {
      ...mushaf,
      pages: mushaf.pages.filter((p) => p.page_number !== 20),
    };
    const ctx = createPolicyEngineContext(focusedMushaf, mutashabihat, {
      verificationPolicy: 'verified_only',
      enforceCanonicalBoundaries: false,
    });

    // 1) Generate paper_1 in batch_reclaim -> must occupy (page 15, line 1)
    const firstPaper = selectExamPaper(ctx, {
      decadeMode: '1-10',
      verificationPolicy: 'verified_only',
      batchId: 'batch_reclaim',
      paperId: 'paper_1',
      maxReuse: 1,
    });
    const [q1, q2, q3] = firstPaper.questions;
    expect(q1.online_page).toBe(15);
    expect(q1.start_line).toBe(1);

    const taggedRecords = firstPaper.history_records.map((r) => ({
      ...r,
      paper_id: 'paper_1',
    }));

    // 2) Active usage index shows slot usage = 1, batch lock active, and 3 pair-overlap keys
    const activeIndex = buildActiveUsageIndex(taggedRecords);
    const q1Sig = rangeSignature(q1.surah_number, q1.from_ayah, q1.to_ayah);
    const q2Sig = rangeSignature(q2.surah_number, q2.from_ayah, q2.to_ayah);
    expect(activeIndex.slotCounts.get(slotKey(15, 1))).toBe(1);
    expect(activeIndex.usedSlots.has(slotKey(15, 1))).toBe(true);
    expect(activeIndex.batchUsedQuestions.get('batch_reclaim')?.has(q1Sig)).toBe(true);
    expect(activeIndex.pairOverlapSet.has(canonicalPairKey(q1Sig, q2Sig))).toBe(true);
    expect(activeIndex.pairOverlapSet.size).toBe(3);

    // Same batch & maxReuse=1 must block reusing (page 15, line 1)
    expect(() =>
      selectExamPaper(
        ctx,
        {
          decadeMode: '1-10',
          verificationPolicy: 'verified_only',
          batchId: 'batch_reclaim',
          paperId: 'paper_2',
          maxReuse: 1,
        },
        activeIndex
      )
    ).toThrow(/No eligible Q1/);

    // 3) Delete paper_1 -> rebuild active usage index from remaining non-deleted records
    const remainingRecords = taggedRecords.filter((r) => r.paper_id !== 'paper_1');
    const reclaimedIndex = buildActiveUsageIndex(remainingRecords);

    expect(reclaimedIndex.slotCounts.get(slotKey(15, 1))).toBeUndefined();
    expect(reclaimedIndex.usedSlots.has(slotKey(15, 1))).toBe(false);
    expect(reclaimedIndex.batchUsedQuestions.get('batch_reclaim')).toBeUndefined();
    expect(reclaimedIndex.pairOverlapSet.size).toBe(0);

    // 4) Re-generating in the SAME batch cleanly selects (page 15, line 1) again!
    const regenerated = selectExamPaper(
      ctx,
      {
        decadeMode: '1-10',
        verificationPolicy: 'verified_only',
        batchId: 'batch_reclaim',
        paperId: 'paper_1_regen',
        maxReuse: 1,
      },
      reclaimedIndex
    );
    expect(regenerated.questions[0].online_page).toBe(15);
    expect(regenerated.questions[0].start_line).toBe(1);
    expect(regenerated.questions[2].online_page).toBe(q3.online_page);
  });
});
