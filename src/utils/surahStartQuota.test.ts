import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  createPolicyEngineContext,
  getFirstAyahLineOnPage,
  isValidQ1PageStart,
  paperHasSurahStart,
} from '../../utils/questionSelectionEngine';
import {
  auditMarkazPaper,
  generateMarkazBatch,
  type MarkazGeneratedPaper,
  type MarkazParaGroup,
} from '../../utils/markazFairnessEngine';
import { repairSingleMarkazPaper } from '../../utils/markazBatchRepair';
import {
  DEFAULT_ELIGIBLE_RANGE,
} from '../lib/examPreFlightEngine';
import { buildAllDivisionSegments } from '../lib/divisionSegments';
import { emptyUsageStats } from '../../utils/questionUsageStatsStore';
import { isAllowedQuestionStart } from '../../utils/duplicateStartGuard';
import type { MushafDataset, MutashabihatDataset } from '../../utils/mushafTypes';

function loadJson<T>(relPath: string): T {
  return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')) as T;
}

describe('Markaz Soft Surah-Start Quota (2-3 per Markaz Batch, Policy v2.2)', () => {
  const mushaf = loadJson<MushafDataset>('data/mushaf_15line_full.json');
  const mut = loadJson<MutashabihatDataset>('data/mutashabihat_db.json');
  const ctx = createPolicyEngineContext(mushaf, mut, {
    verificationPolicy: 'verified_only',
    targetMinLines: 10,
    targetMaxLines: 12,
  });
  const firstLineByPage = new Map<number, number>();
  for (const p of mushaf.pages) {
    firstLineByPage.set(p.page_number, getFirstAyahLineOnPage(p));
  }

  it('hits 2-3 distinct surah starts where pool allows across all 7 marhalas and falls back gracefully on tight pools', () => {
    const cases: Array<{ mode: MarkazParaGroup; setCount: number }> = [
      { mode: '1-10', setCount: 20 },
      { mode: '11-20', setCount: 20 },
      { mode: '21-30', setCount: 20 },
      { mode: 'p20_12', setCount: 30 },
      { mode: 'p20_23', setCount: 30 },
      { mode: 'p20_13', setCount: 30 },
      { mode: 'all_three', setCount: 50 },
    ];

    const summaryLog: Record<string, unknown> = {};

    for (const { mode, setCount } of cases) {
      const res = generateMarkazBatch(
        ctx,
        {
          markazCode: `QUOTA-${mode}`,
          markazName: `Quota Test ${mode}`,
          markazZone: 'নরসিংদী সদর',
          paraGroup: mode,
          setCount,
          verificationPolicy: 'verified_only',
        },
        emptyUsageStats()
      );

      expect(res.papers.length).toBe(setCount);
      expect(res.auditScorecard.redCount).toBe(0);
      expect(res.auditScorecard.intraMarkazDuplicates).toBe(0);
      expect(res.auditScorecard.intraMarkazMutDuplicates).toBe(0);

      const stats = res.surahStartStats;
      summaryLog[mode] = stats;

      // Exact telemetry match against generated papers
      const actualSurahs = new Set<number>();
      for (const p of res.papers) {
        const startsInPaper = p.selected.questions.filter((q) => q.from_ayah === 1);
        expect(startsInPaper.length).toBeLessThanOrEqual(1);

        const [q1, q2, q3] = p.selected.questions;
        // Policy v2.2 invariants: Q1 must start on lines 1–5 unless paper has any Ayah-1 Surah start
        const fLine = firstLineByPage.get(q1.online_page) ?? 1;
        if (!paperHasSurahStart(p.selected.questions)) {
          expect(isValidQ1PageStart(q1.start_line, fLine, { allowStartRegionFallback: true })).toBe(true);
        }
        expect(q2.online_page - q1.online_page).toBeGreaterThanOrEqual(2);
        expect(q3.online_page - q2.online_page).toBeGreaterThanOrEqual(2);

        for (const q of p.selected.questions) {
          expect(isAllowedQuestionStart(q.surah_number, q.from_ayah)).toBe(true);
          if (q.from_ayah === 1) actualSurahs.add(q.surah_number);
        }
        // Boosted Q2/Q3 surah starts must stay strictly inside lines 6-15
        if (q2.from_ayah === 1) {
          expect(q2.start_line).toBeGreaterThanOrEqual(6);
          expect(q2.start_line).toBeLessThanOrEqual(15);
        }
        if (q3.from_ayah === 1) {
          expect(q3.start_line).toBeGreaterThanOrEqual(6);
          expect(q3.start_line).toBeLessThanOrEqual(15);
        }
      }

      expect(stats.actual).toBe(actualSurahs.size);
      expect(stats.selectedRefs.length).toBe(stats.actual);

      if (stats.poolAvailable >= 3) {
        expect(stats.actual).toBeGreaterThanOrEqual(2);
        expect(stats.actual).toBeLessThanOrEqual(3);
        expect(stats.shortReason).toBeUndefined();
      } else if (stats.poolAvailable >= 2) {
        expect(stats.actual).toBeGreaterThanOrEqual(2);
        expect(stats.actual).toBeLessThanOrEqual(stats.poolAvailable);
      } else {
        // Tight pool (e.g. p10_b1 has only S3:1-7 strictly eligible)
        expect(stats.actual).toBeLessThanOrEqual(stats.poolAvailable);
        expect(stats.shortReason).toBeTruthy();
      }
    }

    console.log('[Surah-Start Quota Telemetry]', JSON.stringify(summaryLog, null, 2));
  });

  it('scales cleanly for tiny batches (setCount = 1, 2) with max 1 surah start per paper', () => {
    for (const setCount of [1, 2]) {
      const res = generateMarkazBatch(
        ctx,
        {
          markazCode: `TINY-${setCount}`,
          markazName: `Tiny ${setCount}`,
          markazZone: 'নরসিংদী সদর',
          paraGroup: 'all_three',
          setCount,
          verificationPolicy: 'verified_only',
        },
        emptyUsageStats()
      );
      expect(res.papers.length).toBe(setCount);
      expect(res.auditScorecard.redCount).toBe(0);
      expect(res.surahStartStats.targetMax).toBe(Math.min(3, setCount));
      expect(res.surahStartStats.actual).toBe(Math.min(3, setCount));
      for (const p of res.papers) {
        expect(p.selected.questions.filter((q) => q.from_ayah === 1).length).toBeLessThanOrEqual(1);
      }
    }
  });

  it('rotates across available surah starts across consecutive markazes in the same marhala', () => {
    let usage = emptyUsageStats();
    const pickedPerMarkaz: number[][] = [];
    const seenAcrossMarkazes = new Set<number>();

    for (let m = 1; m <= 3; m++) {
      const res = generateMarkazBatch(
        ctx,
        {
          markazCode: `ROT-P30-M${m}`,
          markazName: `Rotation Markaz ${m}`,
          markazZone: 'নরসিংদী সদর',
          paraGroup: 'all_three',
          setCount: 10,
          verificationPolicy: 'verified_only',
          previousMarkazId: m > 1 ? `ROT-P30-M${m - 1}` : undefined,
        },
        usage
      );
      expect(res.auditScorecard.redCount).toBe(0);
      expect(res.surahStartStats.actual).toBeGreaterThanOrEqual(2);
      expect(res.surahStartStats.actual).toBeLessThanOrEqual(3);

      const surahs = res.papers.flatMap((p) =>
        p.selected.questions.filter((q) => q.from_ayah === 1).map((q) => q.surah_number)
      );
      pickedPerMarkaz.push(surahs);
      for (const s of surahs) seenAcrossMarkazes.add(s);
      usage = res.nextUsageStatsPreview;
    }

    console.log('[Surah-Start Rotation p30]', pickedPerMarkaz);
    // Across 3 consecutive markazes on p30 (poolAvailable = 26), we should see > 6 distinct surah starts!
    expect(seenAcrossMarkazes.size).toBeGreaterThanOrEqual(6);

    // Consecutive markazes should not repeat the same surah starts
    const m1Set = new Set(pickedPerMarkaz[0]);
    const overlap12 = pickedPerMarkaz[1].filter((s) => m1Set.has(s));
    expect(overlap12.length).toBe(0);
  });

  it('waives Q1 page-start rule whenever Q1, Q2, or Q3 starts at Ayah 1, stays Red otherwise, and repair never leaks a Red Q1 violation', () => {
    const segmentsMap = buildAllDivisionSegments(DEFAULT_ELIGIBLE_RANGE);
    const baseBatch = generateMarkazBatch(
      ctx,
      {
        markazCode: 'EXEMPT-TEST',
        markazName: 'Exemption Test',
        markazZone: 'নরসিংদী সদর',
        paraGroup: 'all_three',
        setCount: 4,
        verificationPolicy: 'verified_only',
      },
      emptyUsageStats()
    );
    const samplePaper = baseBatch.papers[0];
    const [origQ1, origQ2, origQ3] = samplePaper.selected.questions;

    const auditWithQs = (
      q1: typeof origQ1,
      q2: typeof origQ2,
      q3: typeof origQ3
    ) =>
      auditMarkazPaper(
        {
          ...samplePaper.selected,
          questions: [q1, q2, q3],
        },
        emptyUsageStats(),
        new Set(),
        new Set(),
        1,
        {
          division: 'p30',
          segmentsMap,
          pageFirstAyahLines: firstLineByPage,
          allowQ1StartRegionFallback: true,
        }
      );

    // Ensure non-surah-start baselines for strict negative testing
    const q1NonStartLine9 = { ...origQ1, from_ayah: Math.max(2, origQ1.from_ayah), start_line: 9, start_region: 'middle' as const };
    const q2NonStart = { ...origQ2, from_ayah: Math.max(2, origQ2.from_ayah) };
    const q3NonStart = { ...origQ3, from_ayah: Math.max(2, origQ3.from_ayah) };
    // Shift interior mutashabihat safely if needed so only Q1 page-start differs
    const q2Mid = q2NonStart.mutashabihat.map((m) => ({
      ...m,
      primary_ayah: Math.max(q2NonStart.from_ayah + 1, Math.min(q2NonStart.to_ayah - 1, m.primary_ayah)),
    }));
    const q3Mid = q3NonStart.mutashabihat.map((m) => ({
      ...m,
      primary_ayah: Math.max(q3NonStart.from_ayah + 1, Math.min(q3NonStart.to_ayah - 1, m.primary_ayah)),
    }));
    const cleanQ2NonStart = { ...q2NonStart, mutashabihat: q2Mid };
    const cleanQ3NonStart = { ...q3NonStart, mutashabihat: q3Mid };

    // 1) Case A: Q1 itself starts at from_ayah === 1 on startLine = 10 -> NOT flagged Red for Q1 page-start
    const q1CaseA = { ...origQ1, from_ayah: 1, start_line: 10, start_region: 'middle' as const };
    const auditCaseA = auditWithQs(q1CaseA, cleanQ2NonStart, cleanQ3NonStart);
    expect(auditCaseA.hardErrors.some((e) => e.includes('প্রশ্ন ১ পৃষ্ঠার শুরু থেকে'))).toBe(false);

    // 2) Case B (Q2 starts at Ayah 1): Q1 at startLine = 9 -> NOT flagged Red for Q1 page-start
    const q2CaseB = { ...cleanQ2NonStart, from_ayah: 1 };
    const auditCaseB2 = auditWithQs(q1NonStartLine9, q2CaseB, cleanQ3NonStart);
    expect(auditCaseB2.hardErrors.some((e) => e.includes('প্রশ্ন ১ পৃষ্ঠার শুরু থেকে'))).toBe(false);

    // 2b) Case B (Q3 starts at Ayah 1): Q1 at startLine = 9 -> NOT flagged Red for Q1 page-start
    const q3CaseB = { ...cleanQ3NonStart, from_ayah: 1 };
    const auditCaseB3 = auditWithQs(q1NonStartLine9, cleanQ2NonStart, q3CaseB);
    expect(auditCaseB3.hardErrors.some((e) => e.includes('প্রশ্ন ১ পৃষ্ঠার শুরু থেকে'))).toBe(false);

    // 3) Default Case: NO question starts at Ayah 1 and Q1 is at startLine = 9 -> MUST remain Red
    const auditDefault = auditWithQs(q1NonStartLine9, cleanQ2NonStart, cleanQ3NonStart);
    expect(auditDefault.status).toBe('red');
    expect(auditDefault.hardErrors.some((e) => e.includes('প্রশ্ন ১ পৃষ্ঠার শুরু থেকে'))).toBe(true);

    // 4) Repair safety: start with a paper whose Q1 is at startLine = 9 (exempted ONLY by Q2 from_ayah === 1),
    //    and make Q2 collide with another paper in the batch so repair MUST replace Q2.
    const collidingOther = baseBatch.papers[1];
    const forgedTarget: MarkazGeneratedPaper = {
      ...samplePaper,
      selected: {
        ...samplePaper.selected,
        questions: [
          q1NonStartLine9,
          { ...collidingOther.selected.questions[1], from_ayah: 1 },
          cleanQ3NonStart,
        ],
      },
      audit: {
        ...samplePaper.audit,
        status: 'red',
      },
    };
    const forgedBatch = [forgedTarget, ...baseBatch.papers.slice(1)];
    const repaired = repairSingleMarkazPaper(ctx, forgedTarget, forgedBatch, 0, {
      paraGroup: 'all_three',
      usageStats: emptyUsageStats(),
      markazId: 'EXEMPT-TEST',
      mode: 'red',
    });
    expect(repaired).not.toBeNull();
    if (repaired) {
      expect(
        repaired.audit.hardErrors.some((e) => e.includes('প্রশ্ন ১ পৃষ্ঠার শুরু থেকে'))
      ).toBe(false);
      // Verify the invariant holds directly on the repaired paper
      if (!paperHasSurahStart(repaired.selected.questions)) {
        const rq1 = repaired.selected.questions[0];
        const rfl = firstLineByPage.get(rq1.online_page) ?? 1;
        expect(isValidQ1PageStart(rq1.start_line, rfl, { allowStartRegionFallback: true })).toBe(
          true
        );
      }
    }
  });
});
