import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createPolicyEngineContext } from '../../utils/questionSelectionEngine';
import { generateMarkazBatch } from '../../utils/markazFairnessEngine';
import { emptyUsageStats, type QuestionUsageStats } from '../../utils/questionUsageStatsStore';
import { smartTrimForExamPaper } from '../../utils/arabicTrim';
import type { MushafDataset, MutashabihatDataset } from '../../utils/mushafTypes';

function loadJson<T>(relPath: string): T {
  return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')) as T;
}

describe('Stress-Test Blockers #1, #2 & Polish #4A Regressions', () => {
  const mushaf = loadJson<MushafDataset>('data/mushaf_15line_full.json');
  const mut = loadJson<MutashabihatDataset>('data/mutashabihat_db.json');
  const ctx = createPolicyEngineContext(mushaf, mut, {
    verificationPolicy: 'verified_only',
    targetMinLines: 10,
    targetMaxLines: 12,
  });

  it('Blocker #1: prevents regions.size === 1 saturation when middle/end ranges have higher totalCount than start ranges', () => {
    // Pre-seed ledger so EVERY middle & end range has totalCount = 5 while start ranges have 0
    const saturatedStats: QuestionUsageStats = emptyUsageStats();
    for (const d of ['1-10', '11-20', '21-30'] as const) {
      for (const c of ctx.candidatesByDecade.get(d) || []) {
        if (c.metrics.start_region === 'middle' || c.metrics.start_region === 'end') {
          saturatedStats.ranges[c.id] = {
            totalCount: 5,
            lastMarkazId: 'PREV_SAT',
            lastUsedAt: '2026-12-24T00:00:00.000Z',
          };
        }
      }
    }

    for (const mode of ['all_three', 'p20_13'] as const) {
      const res = generateMarkazBatch(
        ctx,
        {
          markazCode: `SAT-REG-${mode}`,
          markazName: `Saturated Region ${mode}`,
          markazZone: 'নরসিংদী সদর',
          paraGroup: mode,
          setCount: 30,
          previousMarkazId: 'PREV_SAT',
          verificationPolicy: 'verified_only',
        },
        saturatedStats
      );
      expect(res.papers.length).toBe(30);
      expect(res.auditScorecard.redCount).toBe(0);
      expect(res.auditScorecard.intraMarkazDuplicates).toBe(0);
      expect(res.auditScorecard.intraMarkazMutDuplicates).toBe(0);
      for (const p of res.papers) {
        const regions = new Set(p.selected.questions.map((q) => q.start_region));
        expect(regions.size).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('Blocker #2: enforces hard >= 4-word closing floor (expanding cleanly past dangling particles) with spoilerConflict=true', () => {
    // Covers all 4 distinct closing patterns behind the 6 affected ranges:
    // 3:25-29, 6:20-26/6:21-26, 8:49-53, 53:28-36/53:29-36
    const cases: Array<{
      label: string;
      text: string;
      forbidden: string[];
      expectedCloseContains: string;
    }> = [
      {
        label: '3:25-29 (على كل شيء قدير)',
        text: 'فَكَیۡفَ إِذَا جَمَعۡنَـٰهُمۡ لِیَوۡمࣲ لَّا رَیۡبَ فِیهِ وَوُفِّیَتۡ كُلُّ نَفۡسࣲ مَّا كَسَبَتۡ وَهُمۡ لَا یُظۡلَمُونَ قُلِ ٱللَّهُمَّ مَـٰلِكَ ٱلۡمُلۡكِ تُؤۡتِی ٱلۡمُلۡكَ مَن تَشَاۤءُ وَتَنزِعُ ٱلۡمُلۡكَ مِمَّن تَشَاۤءُ وَٱللَّهُ عَلَىٰ كُلِّ شَیۡءࣲ قَدِیرࣱ',
        forbidden: ['وَٱللَّهُ عَلَىٰ كُلِّ شَیۡءࣲ'],
        expectedCloseContains: 'عَلَىٰ كُلِّ شَیۡءࣲ قَدِیرࣱ',
      },
      {
        label: '6:20-26 / 6:21-26 (إلا أنفسهم وما يشعرون)',
        text: 'ٱلَّذِینَ ءَاتَیۡنَـٰهُمُ ٱلۡكِتَـٰبَ یَعۡرِفُونَهُۥ كَمَا یَعۡرِفُونَ أَبۡنَاۤءَهُمُۘ ٱلَّذِینَ خَسِرُوۤا۟ أَنفُسَهُمۡ فَهُمۡ لَا یُؤۡمِنُونَ وَمَنۡ أَظۡلَمُ مِمَّنِ ٱفۡتَرَىٰ عَلَى ٱللَّهِ كَذِبًا أَوۡ كَذَّبَ بِـَٔایَـٰتِهِۦ وَإِن یُهۡلِكُونَ إِلَّاۤ أَنفُسَهُمۡ وَمَا یَشۡعُرُونَ',
        forbidden: ['یُهۡلِكُونَ إِلَّاۤ أَنفُسَهُمۡ'],
        expectedCloseContains: 'یُهۡلِكُونَ إِلَّاۤ أَنفُسَهُمۡ وَمَا یَشۡعُرُونَ',
      },
      {
        label: '8:49-53 (وأن الله سميع عليم)',
        text: 'إِذۡ یَقُولُ ٱلۡمُنَـٰفِقُونَ وَٱلَّذِینَ فِی قُلُوبِهِم مَّرَضٌ غَرَّ هَـٰۤؤُلَاۤءِ دِینُهُمۡۗ وَمَن یَتَوَكَّلۡ عَلَى ٱللَّهِ فَإِنَّ ٱللَّهَ عَزِیزٌ حَكِیمࣱ ذَٰلِكَ بِأَنَّ ٱللَّهَ لَمۡ یَكُ مُغَیِّرࣰا نِّعۡمَةً أَنۡعَمَهَا بِأَنفُسِهِمۡ وَأَنَّ ٱللَّهَ سَمِیعٌ عَلِیمࣱ',
        forbidden: ['وَأَنَّ ٱللَّهَ سَمِیعٌ عَلِیمࣱ'],
        expectedCloseContains: 'وَأَنَّ ٱللَّهَ سَمِیعٌ عَلِیمࣱ',
      },
      {
        label: '53:28-36 / 53:29-36 (بما في صحف موسى)',
        text: 'وَمَا لَهُم بِهِۦ مِنۡ عِلۡمٍۖ إِن یَتَّبِعُونَ إِلَّا ٱلظَّنَّۖ وَإِنَّ ٱلظَّنَّ لَا یُغۡنِی مِنَ ٱلۡحَقِّ شَیۡـࣰٔا فَأَعۡرِضۡ عَن مَّن تَوَلَّىٰ عَن ذِكۡرِنَا وَلَمۡ یُرِدۡ إِلَّا ٱلۡحَیَوٰةَ ٱلدُّنۡیَا أَمۡ لَمۡ یُنَبَّأۡ بِمَا فِی صُحُفِ مُوسَىٰ',
        forbidden: ['یُنَبَّأۡ بِمَا فِی صُحُفِ'],
        expectedCloseContains: 'یُنَبَّأۡ بِمَا فِی صُحُفِ مُوسَىٰ',
      },
    ];

    for (const c of cases) {
      const res = smartTrimForExamPaper(c.text, {
        forbiddenMutashabihatPhrases: c.forbidden,
      });
      expect(res.wasTrimmed, c.label).toBe(true);
      const closeWords = res.closingPhrase.split(/[ \t]+/).filter((w) => w && w !== '۝');
      expect(closeWords.length, c.label).toBeGreaterThanOrEqual(4);
      expect(res.closingPhrase, c.label).toContain(c.expectedCloseContains);
      expect(res.spoilerConflict, c.label).toBe(true);
    }
  });

  it('Polish #4A: enforces strict maxSurahStartPerPaper = 1 even when regular ranges have higher global usage', () => {
    // Pre-seed ledger so EVERY regular (from_ayah > 1) range has totalCount = 5 while from_ayah === 1 has 0
    const skewedStats: QuestionUsageStats = emptyUsageStats();
    for (const d of ['1-10', '11-20', '21-30'] as const) {
      for (const c of ctx.candidatesByDecade.get(d) || []) {
        if (c.from_ayah > 1) {
          skewedStats.ranges[c.id] = {
            totalCount: 5,
            lastMarkazId: 'PREV_REG',
            lastUsedAt: '2026-12-24T00:00:00.000Z',
          };
        }
      }
    }

    for (const mode of ['21-30', 'p20_23', 'p20_13'] as const) {
      const res = generateMarkazBatch(
        ctx,
        {
          markazCode: `MAX1-${mode}`,
          markazName: `Max1 ${mode}`,
          markazZone: 'নরসিংদী সদর',
          paraGroup: mode,
          setCount: 20,
          previousMarkazId: 'PREV_REG',
          verificationPolicy: 'verified_only',
        },
        skewedStats
      );
      expect(res.papers.length).toBe(20);
      expect(res.auditScorecard.redCount).toBe(0);
      for (const p of res.papers) {
        const startCount = p.selected.questions.filter((q) => q.from_ayah === 1).length;
        expect(startCount).toBeLessThanOrEqual(1);
      }
    }
  });
});
