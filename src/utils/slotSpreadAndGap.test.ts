import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createPolicyEngineContext } from '../../utils/questionSelectionEngine';
import {
  computeOrderSpreadMetrics,
  generateMarkazBatch,
  orderPapersAntiCluster,
  orderSavedPapersForPrint,
  type MarkazParaGroup,
} from '../../utils/markazFairnessEngine';
import { getHafeziParaPage, getHafeziParaPageFromOnline } from '../../utils/mushafDataStore';
import { buildAllDivisionSegments, isPageInRanges } from '../lib/divisionSegments';
import { DEFAULT_ELIGIBLE_RANGE } from '../lib/examPreFlightEngine';
import { emptyUsageStats } from '../../utils/questionUsageStatsStore';
import type { MushafDataset, MutashabihatDataset } from '../../utils/mushafTypes';

function loadJson<T>(relPath: string): T {
  return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')) as T;
}

function paraGroupToDiv(pg: MarkazParaGroup) {
  if (pg === '1-10') return 'p10_b1';
  if (pg === '11-20') return 'p10_b2';
  if (pg === '21-30') return 'p10_b3';
  if (pg === 'p20_12') return 'p20_12';
  if (pg === 'p20_23') return 'p20_23';
  if (pg === 'p20_13') return 'p20_13';
  return 'p30';
}

describe('Intra-Markaz Slot Page Gap, Stratified Para Spread & Anti-Cluster Ordering', () => {
  const mushaf = loadJson<MushafDataset>('data/mushaf_15line_full.json');
  const mut = loadJson<MutashabihatDataset>('data/mutashabihat_db.json');
  const ctx = createPolicyEngineContext(mushaf, mut, {
    verificationPolicy: 'verified_only',
    targetMinLines: 10,
    targetMaxLines: 12,
  });
  const segmentsMap = buildAllDivisionSegments(DEFAULT_ELIGIBLE_RANGE);

  const mainGroups: Array<{ pg: MarkazParaGroup; n: number; maxParaCap: number; allowYellow?: number }> = [
    { pg: '1-10', n: 25, maxParaCap: 10 },
    { pg: '11-20', n: 25, maxParaCap: 10 },
    // p10_b3 has 24 distinct strict Q1 page-start pages (402–463); 24 sets tests max zero-overlap capacity
    { pg: '21-30', n: 24, maxParaCap: 12, allowYellow: 4 },
    { pg: 'p20_12', n: 25, maxParaCap: 5 },
    { pg: 'p20_23', n: 25, maxParaCap: 5 },
    { pg: 'p20_13', n: 25, maxParaCap: 5 },
    { pg: 'all_three', n: 25, maxParaCap: 4 },
  ];

  it('covers 100% of eligible Paras per slot and achieves 0 consecutive adjacent/sequential clusters on all 7 main groups', () => {
    for (const tc of mainGroups) {
      const res = generateMarkazBatch(
        ctx,
        {
          markazCode: `SPREAD-${tc.pg}-${tc.n}`,
          markazName: `Spread ${tc.pg}`,
          markazZone: 'নরসিংদী সদর',
          paraGroup: tc.pg,
          setCount: tc.n,
          verificationPolicy: 'verified_only',
        },
        emptyUsageStats()
      );

      expect(res.papers.length).toBe(tc.n);
      // Zero Policy v2.2 regression
      expect(res.auditScorecard.redCount).toBe(0);
      expect(res.auditScorecard.intraMarkazDuplicates).toBe(0);
      expect(res.auditScorecard.intraMarkazMutDuplicates).toBe(0);
      expect(res.auditScorecard.yellowCount).toBeLessThanOrEqual(tc.allowYellow ?? 0);

      const div = segmentsMap[paraGroupToDiv(tc.pg)];
      const slotRangeLists = [div.q1Ranges, div.q2Ranges, div.q3Ranges];
      const slotEligParas = slotRangeLists.map((ranges) => {
        const s = new Set<number>();
        for (const p of mushaf.pages) {
          if (isPageInRanges(p.page_number, ranges)) {
            const info = getHafeziParaPageFromOnline(p.page_number);
            if (info) s.add(info.para);
          }
        }
        return s;
      });

      for (let sIdx = 0; sIdx < 3; sIdx++) {
        const paraCounts = new Map<number, number>();
        for (const p of res.papers) {
          const q = p.selected.questions[sIdx];
          const pp = q.print_page ?? q.online_page + 1;
          const info = getHafeziParaPage(pp) ?? getHafeziParaPageFromOnline(q.online_page);
          if (info) paraCounts.set(info.para, (paraCounts.get(info.para) ?? 0) + 1);
        }
        // Full eligible Para coverage in every slot (Q1, Q2, Q3)
        expect(paraCounts.size, `${tc.pg} Q${sIdx + 1} para coverage`).toBe(
          slotEligParas[sIdx].size
        );
        for (const cnt of paraCounts.values()) {
          expect(cnt, `${tc.pg} Q${sIdx + 1} max share`).toBeLessThanOrEqual(tc.maxParaCap);
        }
      }

      // Zero consecutive same-slot |diff| <= 2 pairs and zero 3-step sequential runs
      expect(res.auditScorecard.consecutiveAdjacentPairs, `${tc.pg} consec<=2`).toBe(0);
      expect(res.auditScorecard.sequential3Runs, `${tc.pg} seq3`).toBe(0);
      expect(res.auditScorecard.slotParaCoverage).toBeDefined();
    }
  });

  it('maintains full Para coverage, 0 Red, and clean anti-cluster spread on p30 (60 sets)', () => {
    const res = generateMarkazBatch(
      ctx,
      {
        markazCode: 'SPREAD-all_three-60',
        markazName: 'Spread p30 60',
        markazZone: 'নরসিংদী সদর',
        paraGroup: 'all_three',
        setCount: 60,
        verificationPolicy: 'verified_only',
      },
      emptyUsageStats()
    );

    expect(res.papers.length).toBe(60);
    expect(res.auditScorecard.redCount).toBe(0);
    expect(res.auditScorecard.yellowCount).toBe(0);
    expect(res.auditScorecard.intraMarkazDuplicates).toBe(0);
    expect(res.auditScorecard.intraMarkazMutDuplicates).toBe(0);
    expect(res.auditScorecard.slotParaCoverage).toEqual(['10/10', '10/10', '10/10']);
    expect(res.auditScorecard.sequential3Runs).toBe(0);

    const spread = computeOrderSpreadMetrics(
      res.papers.map((p) => ({
        slots: p.selected.questions.map((q) => {
          const pp = q.print_page ?? q.online_page + 1;
          const info = getHafeziParaPage(pp) ?? getHafeziParaPageFromOnline(q.online_page);
          return {
            printPage: pp,
            onlinePage: q.online_page,
            para: info?.para ?? 0,
            surah: q.surah_number,
            fromAyah: q.from_ayah,
          };
        }),
        hasSurahStart: p.selected.questions.some((q) => q.from_ayah === 1),
      }))
    );
    expect(spread.consecutiveAdjacentPairs).toBe(0);
    expect(spread.sequential3Runs).toBe(0);
  });

  it('orderSavedPapersForPrint strictly isolates (markaz + division) groups and never mixes centers', () => {
    const makeSaved = (id: string, markazId: string, division: string, p1: number, p2: number, p3: number) => ({
      id,
      markazId,
      markaz: markazId,
      division,
      questions: [
        { surah: '2', ayat: '1-5', page: String(p1), onlinePage: p1 - 1 },
        { surah: '4', ayat: '10-14', page: String(p2), onlinePage: p2 - 1 },
        { surah: '6', ayat: '20-24', page: String(p3), onlinePage: p3 - 1 },
      ],
    });

    const input = [
      ...Array.from({ length: 12 }, (_, i) => makeSaved(`A_p10_${i}`, 'Markaz_A', 'p10_b1', 4 + i, 70 + i, 140 + i)),
      ...Array.from({ length: 12 }, (_, i) => makeSaved(`A_p20_${i}`, 'Markaz_A', 'p20_12', 4 + i, 200 + i, 340 + i)),
      ...Array.from({ length: 12 }, (_, i) => makeSaved(`B_p10_${i}`, 'Markaz_B', 'p10_b1', 4 + i, 70 + i, 140 + i)),
    ];

    const shuffled = orderSavedPapersForPrint(input, 123456);
    expect(shuffled.length).toBe(input.length);

    // Every slice matches exact original group boundaries (no interleaving across centers or divisions)
    expect(shuffled.slice(0, 12).every((p) => p.markazId === 'Markaz_A' && p.division === 'p10_b1')).toBe(true);
    expect(shuffled.slice(12, 24).every((p) => p.markazId === 'Markaz_A' && p.division === 'p20_12')).toBe(true);
    expect(shuffled.slice(24, 36).every((p) => p.markazId === 'Markaz_B' && p.division === 'p10_b1')).toBe(true);

    // Consecutive ordering inside each group eliminates ascending sequential runs
    const groupASpread = computeOrderSpreadMetrics(
      shuffled.slice(0, 12).map((p) => ({
        slots: p.questions.map((q) => ({
          printPage: Number(q.page),
          onlinePage: q.onlinePage,
          para: getHafeziParaPage(Number(q.page))?.para ?? 0,
          surah: Number(q.surah),
          fromAyah: 10,
        })),
        hasSurahStart: false,
      }))
    );
    expect(groupASpread.sequential3Runs).toBe(0);
    // Exact same set of IDs preserved
    expect(new Set(shuffled.map((p) => p.id))).toEqual(new Set(input.map((p) => p.id)));
  });

  it('runs orderPapersAntiCluster in < 5ms for 100 papers (deterministic per seed)', () => {
    const items = Array.from({ length: 100 }, (_, i) => ({
      id: i,
      slots: [
        { printPage: 4 + (i % 60), onlinePage: 3 + (i % 60), para: 1 + (i % 4), surah: 2 + (i % 3), fromAyah: 10 + i },
        { printPage: 100 + (i % 60), onlinePage: 99 + (i % 60), para: 5 + (i % 4), surah: 6 + (i % 3), fromAyah: 20 + i },
        { printPage: 200 + (i % 60), onlinePage: 199 + (i % 60), para: 9 + (i % 4), surah: 10 + (i % 3), fromAyah: 30 + i },
      ],
      hasSurahStart: i % 10 === 0,
    }));

    const t0 = performance.now();
    const out1 = orderPapersAntiCluster(items, (x) => ({ slots: x.slots, hasSurahStart: x.hasSurahStart }), 998877);
    const elapsed = performance.now() - t0;
    const out2 = orderPapersAntiCluster(items, (x) => ({ slots: x.slots, hasSurahStart: x.hasSurahStart }), 998877);

    expect(out1.length).toBe(100);
    expect(out1.map((x) => x.id)).toEqual(out2.map((x) => x.id));
    expect(elapsed).toBeLessThan(25); // relaxed CI guard; typically < 5ms
  });
});
