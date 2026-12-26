import { describe, expect, it, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  createPolicyEngineContext,
  isValidQ1PageStart,
  paperHasSurahStart,
} from '../../utils/questionSelectionEngine';
import {
  auditMarkazPaper,
  canonicalMutashabihatGroupId,
  generateMarkazBatch,
  paraGroupToDivisionKey,
} from '../../utils/markazFairnessEngine';
import {
  emptyUsageStats,
  reconcileUsageStatsWithActivePapers,
  type ActivePaperUsageLike,
} from '../../utils/questionUsageStatsStore';
import {
  CHECKPOINTS_STORE,
  TANZIM_BULK_DB_NAME,
  TANZIM_BULK_DB_VERSION,
  USAGE_STATS_STORE,
  openTanzimBulkStore,
} from '../../utils/tanzimBulkDb';
import { saveBulkCheckpoint } from '../../utils/bulkCheckpointStore';
import {
  assertPaperFollowsThreeThirdsAndOrder,
  buildAllDivisionSegments,
} from '../lib/divisionSegments';
import { DEFAULT_ELIGIBLE_RANGE } from '../lib/examPreFlightEngine';
import type { MushafDataset, MutashabihatDataset, MutashabihatEntry } from '../../utils/mushafTypes';

function loadJson<T>(relPath: string): T {
  return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')) as T;
}

function getAllowSampleContext() {
  const mushaf = loadJson<MushafDataset>('data/mushaf_15line_full.json');
  const mut = loadJson<MutashabihatDataset>('data/mutashabihat_db.json');
  return {
    mushaf,
    mut,
    ctx: createPolicyEngineContext(mushaf, mut, {
      verificationPolicy: 'allow_sample',
      targetMinLines: 10,
      targetMaxLines: 12,
    }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Batch 1 Audit Fixes (C1, C2, C3, C6, W1)', () => {
  it('C1: all 610 pages are verified (608 qul_15line + 2 manual_pdf on pages 2 & 3) with 0 sample pages', () => {
    const mushaf = loadJson<
      MushafDataset & {
        pages: Array<MushafDataset['pages'][number] & { verified?: boolean; is_sample?: boolean; line_source?: string }>;
      }
    >('data/mushaf_15line_full.json');
    expect(mushaf.pages.length).toBe(610);
    expect(mushaf.verified).toBe(true);
    expect(mushaf.is_sample).toBe(false);

    const verifiedCount = mushaf.pages.filter(
      (p) => p.verified === true && p.verification_status === 'verified'
    ).length;
    const sampleCount = mushaf.pages.filter(
      (p) => p.is_sample === true || p.verification_status === 'sample'
    ).length;
    const qulCount = mushaf.pages.filter((p) => p.line_source === 'qul_15line').length;
    const manualPdfPages = mushaf.pages
      .filter((p) => p.line_source === 'manual_pdf')
      .map((p) => p.page_number)
      .sort((a, b) => a - b);

    expect(verifiedCount).toBe(610);
    expect(sampleCount).toBe(0);
    expect(qulCount).toBe(608);
    expect(manualPdfPages).toEqual([2, 3]);
  });

  it('C2: enforces Policy v2.2 rules across all_three, 1-10, and p20_13 batches', () => {
    const { ctx } = getAllowSampleContext();
    const segmentsMap = buildAllDivisionSegments(DEFAULT_ELIGIBLE_RANGE);

    // Full 100 sets for all_three (q1=140, q2=161, q3=145 pages -> fits 100 with 0 red),
    // plus realistic unique-pool batches for p20_13 (q2=49 pages) and 1-10 (q1=40 pages)
    const cases = [
      { paraGroup: 'all_three' as const, setCount: 100 },
      { paraGroup: 'p20_13' as const, setCount: 40 },
      { paraGroup: '1-10' as const, setCount: 30 },
    ];

    for (const tc of cases) {
      const divKey = paraGroupToDivisionKey(tc.paraGroup);
      const res = generateMarkazBatch(
        ctx,
        {
          markazCode: `BATCH1-${tc.paraGroup}`,
          markazName: `Test ${tc.paraGroup}`,
          markazZone: 'নরসিংদী সদর',
          paraGroup: tc.paraGroup,
          setCount: tc.setCount,
          verificationPolicy: 'allow_sample',
        },
        emptyUsageStats()
      );

      expect(res.papers.length).toBe(tc.setCount);
      expect(res.auditScorecard.intraMarkazDuplicates).toBe(0);
      expect(res.auditScorecard.intraMarkazMutDuplicates).toBe(0);
      expect(res.auditScorecard.redCount).toBe(0);

      for (const item of res.papers) {
        const [q1, q2, q3] = item.selected.questions;
        // Policy v2.2 Q1 Page-Start Rule (Lines 1-5 unless paper contains a Surah-start Ayah 1)
        if (!paperHasSurahStart(item.selected.questions)) {
          expect(isValidQ1PageStart(q1.start_line, 1, { allowStartRegionFallback: true })).toBe(true);
        }
        // Ascending Three-Thirds order + >= 2 page gap
        expect(() =>
          assertPaperFollowsThreeThirdsAndOrder(
            divKey,
            [q1.online_page, q2.online_page, q3.online_page],
            segmentsMap
          )
        ).not.toThrow();
        // Strictly interior Mutashabihat
        for (const q of [q2, q3]) {
          expect(q.mutashabihat.length).toBeGreaterThan(0);
          for (const m of q.mutashabihat) {
            expect(m.primary_ayah).toBeGreaterThan(q.from_ayah);
            expect(m.primary_ayah).toBeLessThan(q.to_ayah);
          }
        }
        // Distinct canonical Mutashabihat group IDs between Q2 and Q3
        const g2 = canonicalMutashabihatGroupId(q2.mutashabihat[0]);
        const g3 = canonicalMutashabihatGroupId(q3.mutashabihat[0]);
        expect(g2).not.toBe(g3);
      }
    }

    // Pool-exhaustion safety: 100 sets in p20_13 exceeds Segment 2's unique pages (49),
    // so excess papers MUST be strictly flagged 'red' instead of silently emitting duplicates.
    const exhaustedP2013 = generateMarkazBatch(
      ctx,
      {
        markazCode: 'BATCH1-p20_13-OVERFLOW',
        markazName: 'Test Overflow p20_13',
        markazZone: 'নরসিংদী সদর',
        paraGroup: 'p20_13',
        setCount: 100,
        verificationPolicy: 'allow_sample',
      },
      emptyUsageStats()
    );
    expect(exhaustedP2013.auditScorecard.redCount).toBeGreaterThan(0);
    expect(exhaustedP2013.auditScorecard.intraMarkazDuplicates).toBeGreaterThan(0);
  });

  it('C3: normalizes mirrored Mutashabihat group IDs and rejects ayah overlaps + duplicate groups as red', () => {
    const entryA: MutashabihatEntry = {
      id: 'mut_db_1',
      primary_surah: 2,
      primary_ayah: 50,
      juz_number: 1,
      decade: '1-10',
      type: 'different_surah',
      difficulty: 3,
      verified: true,
      references: [{ surah_number: 7, ayah_number: 100, juz_number: 9 }],
    };
    const entryBMirrored: MutashabihatEntry = {
      id: 'mut_db_99',
      primary_surah: 7,
      primary_ayah: 100,
      juz_number: 9,
      decade: '1-10',
      type: 'different_surah',
      difficulty: 3,
      verified: true,
      references: [{ surah_number: 2, ayah_number: 50, juz_number: 1 }],
    };

    const gA = canonicalMutashabihatGroupId(entryA);
    const gB = canonicalMutashabihatGroupId(entryBMirrored);
    expect(gA).toBe(gB);
    expect(gA).toBe('mgrp:2:50|7:100');

    const audit = auditMarkazPaper(
      {
        decade_mode: 'all_three',
        division: 'p30',
        questions: [
          {
            role: 'Q1_EASY',
            surah_number: 2,
            from_ayah: 16,
            to_ayah: 24,
            ayat_range_label: '16-24',
            online_page: 10,
            end_online_page: 11,
            start_line: 1,
            end_line: 11,
            line_count: 11,
            start_region: 'start',
            juz_number: 1,
            decade: '1-10',
            crosses_page: true,
            difficulty: 'easy',
            mutashabihat: [],
            verification_status: 'sample',
          },
          {
            role: 'Q2_MUTASHABIHAT',
            surah_number: 2,
            from_ayah: 45,
            to_ayah: 55,
            ayat_range_label: '45-55',
            online_page: 250,
            end_online_page: 251,
            start_line: 6,
            end_line: 1,
            line_count: 11,
            start_region: 'middle',
            juz_number: 12,
            decade: '11-20',
            crosses_page: true,
            difficulty: 'medium',
            mutashabihat: [entryA],
            verification_status: 'sample',
          },
          {
            role: 'Q3_BALANCED',
            surah_number: 7,
            from_ayah: 95,
            to_ayah: 105,
            ayat_range_label: '95-105',
            online_page: 460,
            end_online_page: 461,
            start_line: 11,
            end_line: 6,
            line_count: 11,
            start_region: 'end',
            juz_number: 23,
            decade: '21-30',
            crosses_page: true,
            difficulty: 'hard',
            mutashabihat: [entryBMirrored],
            verification_status: 'sample',
          },
        ],
        region_diversity_count: 3,
        regions_used: ['start', 'middle', 'end'],
        difficulty_profile: ['easy', 'medium', 'hard'],
        verification_policy: 'allow_sample',
        warnings: [],
        history_records: [],
      },
      emptyUsageStats(),
      new Set(['99:1-5']), // non-identical string key
      new Set(),
      1,
      {
        division: 'p30',
        usedSpansInMarkazBefore: [{ surah_number: 2, from_ayah: 20, to_ayah: 28 }], // overlaps Q1 (2:16-24)
        usedGroupsInMarkazBefore: new Set([gA]),
      }
    );

    expect(audit.status).toBe('red');
    expect(audit.hardErrors.some((e) => e.includes('গ্রুপ'))).toBe(true);
    expect(audit.hardErrors.some((e) => e.includes('ওভারল্যাপ'))).toBe(true);
  });

  it('C6: openTanzimBulkStore uses unified version 3 with both stores and saveBulkCheckpoint surfaces errors', async () => {
    const createdStores = new Set<string>();
    const openedVersions: number[] = [];

    const mockDb = {
      objectStoreNames: {
        contains: (name: string) => createdStores.has(name),
      },
      createObjectStore: (name: string) => {
        createdStores.add(name);
        return {};
      },
      close: () => {},
    };

    const mockFactory = {
      open: (name: string, version?: number) => {
        expect(name).toBe(TANZIM_BULK_DB_NAME);
        openedVersions.push(version ?? 0);
        const req: any = {
          result: mockDb,
          error: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        queueMicrotask(() => {
          req.onupgradeneeded?.();
          req.onsuccess?.();
        });
        return req;
      },
    } as unknown as IDBFactory;

    await openTanzimBulkStore(mockFactory);
    await openTanzimBulkStore(mockFactory);

    expect(openedVersions).toEqual([TANZIM_BULK_DB_VERSION, TANZIM_BULK_DB_VERSION]);
    expect(TANZIM_BULK_DB_VERSION).toBe(3);
    expect(createdStores.has(CHECKPOINTS_STORE)).toBe(true);
    expect(createdStores.has(USAGE_STATS_STORE)).toBe(true);

    // Surface checkpoint write failures instead of swallowing
    vi.stubGlobal('indexedDB', {
      open: () => {
        const req: any = {
          error: new Error('Disk quota exceeded'),
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null,
          onblocked: null,
        };
        queueMicrotask(() => req.onerror?.());
        return req;
      },
    });
    vi.stubGlobal('window', {
      localStorage: {
        setItem: () => {
          throw new Error('LS full');
        },
        getItem: () => null,
        removeItem: () => {},
      },
    });

    const saveRes = await saveBulkCheckpoint({
      batchId: 'b1',
      ownerId: 'u1',
      createdAtIso: new Date().toISOString(),
      updatedAtIso: new Date().toISOString(),
      approved: false,
      decadeMode: 'all_three',
      examTitle: 'Test',
      items: [],
      committedDocIds: [],
      failedChunks: [],
    });

    expect(saveRes.saved).toBe(false);
    expect(saveRes.storage).toBe('none');
    expect(saveRes.error).toContain('চেকপয়েন্ট সংরক্ষণ ব্যর্থ');
  });

  it('W1: reconcileUsageStatsWithActivePapers decrements counts accurately to 0 on delete using explicit mutashabihatIds', () => {
    const paper1: ActivePaperUsageLike = {
      id: 'p1',
      markaz: 'MKZ-1',
      createdAt: '2026-12-20T00:00:00.000Z',
      quranQuestions: [
        { surah: 2, ayat: '20-25', onlinePage: 5, startLine: 1, mutashabihatIds: [] },
        { surah: 12, ayat: '10-15', onlinePage: 240, startLine: 6, mutashabihatIds: ['mut_x'] },
      ],
    };
    const paper2: ActivePaperUsageLike = {
      id: 'p2',
      markaz: 'MKZ-2',
      createdAt: '2026-12-21T00:00:00.000Z',
      quranQuestions: [
        { surah: 2, ayat: '20-25', onlinePage: 5, startLine: 1, mutashabihatIds: [] },
        { surah: 12, ayat: '10-15', onlinePage: 240, startLine: 6, mutashabihatIds: ['mut_x', 'mut_y'] },
      ],
    };

    const staleStored = {
      ranges: { '2:20-25': { totalCount: 99, lastMarkazId: 'OLD', lastUsedAt: '2026-12-22T00:00:00.000Z' } },
      mutashabihat: { mut_x: { totalCount: 99, lastMarkazId: 'OLD', lastUsedAt: '2026-12-22T00:00:00.000Z' } },
      lastMarkazId: 'OLD',
      updatedAt: '2026-12-22T00:00:00.000Z',
    };

    // Full dataset: 2 active papers -> ignores stale 99 count
    const both = reconcileUsageStatsWithActivePapers(staleStored, [paper1, paper2], undefined, {
      isFullDataset: true,
    });
    expect(both.ranges['2:20-25'].totalCount).toBe(2);
    expect(both.mutashabihat['mut_x'].totalCount).toBe(2);
    expect(both.mutashabihat['mut_y'].totalCount).toBe(1);

    // Partial delete (remove paper1) -> drops cleanly to 1
    const afterOneDelete = reconcileUsageStatsWithActivePapers(both, [paper2], undefined, {
      isFullDataset: true,
    });
    expect(afterOneDelete.ranges['2:20-25'].totalCount).toBe(1);
    expect(afterOneDelete.mutashabihat['mut_x'].totalCount).toBe(1);
    expect(afterOneDelete.mutashabihat['mut_y'].totalCount).toBe(1);

    // Bulk delete (remove all) -> drops cleanly to absent (0)
    const afterBulkDelete = reconcileUsageStatsWithActivePapers(afterOneDelete, [], undefined, {
      isFullDataset: true,
    });
    expect(afterBulkDelete.ranges['2:20-25']?.totalCount ?? 0).toBe(0);
    expect(afterBulkDelete.mutashabihat['mut_x']?.totalCount ?? 0).toBe(0);
    expect(afterBulkDelete.lastMarkazId).toBeUndefined();
  });
});
