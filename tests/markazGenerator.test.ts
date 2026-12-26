import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  smartTrimArabicAyahs,
  smartTrimArabicAyahsWithMeta,
  smartTrimForExamPaper,
  extractNormalizedPrefix,
} from '../utils/arabicTrim';
import {
  computeWordSelectionMetrics,
  findSurahStartPrintPage,
} from '../utils/mushafLayout';
import {
  getVerifiedMushafPagesFile,
  loadDefaultMutashabihatDataset,
  loadFullMushafDataset,
} from '../utils/mushafDataStore';
import { createPolicyEngineContext } from '../utils/questionSelectionEngine';
import { generateMarkazBatch } from '../utils/markazFairnessEngine';
import {
  decrementUsageStats,
  emptyUsageStats,
  incrementUsageStats,
  verifyMushafDataIntegrity,
} from '../utils/questionUsageStatsStore';
import { skipExistingDocIds } from '../utils/questionService';
import type { MushafDataset, MutashabihatDataset } from '../utils/mushafTypes';

function loadJson<T>(relPath: string): T {
  const fullPath = path.resolve(process.cwd(), relPath);
  return JSON.parse(fs.readFileSync(fullPath, 'utf8')) as T;
}

function getRealVerifiedContext() {
  const rawMushaf = loadJson<MushafDataset>('data/mushaf_15line_full.json');
  const rawMut = loadJson<MutashabihatDataset>('data/mutashabihat_db.json');

  const mushaf: MushafDataset = {
    ...rawMushaf,
    verified: true,
    is_sample: false,
    pages: rawMushaf.pages.map((p) => ({ ...p, verification_status: 'verified' })),
  };
  const mut: MutashabihatDataset = {
    ...rawMut,
    verified: true,
    is_sample: false,
    entries: rawMut.entries.map((e) => ({
      ...e,
      verified: true,
      verification_status: 'verified',
    })),
  };

  return {
    mushaf,
    mut,
    ctx: createPolicyEngineContext(mushaf, mut, {
      verificationPolicy: 'verified_only',
      targetMinLines: 10,
      targetMaxLines: 12,
    }),
  };
}

describe('Markaz-First Deterministic Generator & Safety Guards', () => {
  it('verifies 610-page Mushaf integrity with no duplicates (416/423/461) and valid 2/3 boundary', () => {
    const verifiedFile = getVerifiedMushafPagesFile();
    const rawMushaf = loadJson<MushafDataset>('data/mushaf_15line_full.json');
    const report = verifyMushafDataIntegrity(verifiedFile, rawMushaf);

    expect(report.valid).toBe(true);
    expect(report.totalVerifiedPages).toBe(610);
    expect(report.duplicateOnlinePages).toEqual([]);
    expect(report.duplicatePrintPages).toEqual([]);
    expect(report.boundaryOk).toBe(true);
    expect(report.decadeLineCoverage['1-10']).toBeGreaterThan(0);
    expect(report.decadeLineCoverage['11-20']).toBeGreaterThan(0);
    expect(report.decadeLineCoverage['21-30']).toBeGreaterThan(0);
  });

  it('1) generates a 60-set Markaz with 0 intra-markaz duplicates (all_three & 11-20 Para)', () => {
    const { ctx } = getRealVerifiedContext();

    const runAllThree = generateMarkazBatch(
      ctx,
      {
        markazCode: 'MKZ-101',
        markazName: 'মারকায আল-ইসলাম',
        markazZone: 'ঢাকা',
        paraGroup: 'all_three',
        setCount: 60,
        verificationPolicy: 'verified_only',
      },
      emptyUsageStats()
    );

    expect(runAllThree.papers.length).toBe(60);
    expect(runAllThree.auditScorecard.intraMarkazDuplicates).toBe(0);
    expect(runAllThree.auditScorecard.redCount).toBe(0);

    // Every question must strictly be 10-12 lines and Q2/Q3 must have distinct Mutashabihat IDs
    for (const p of runAllThree.papers) {
      const [q1, q2, q3] = p.selected.questions;
      expect(q1.line_count).toBeGreaterThanOrEqual(10);
      expect(q1.line_count).toBeLessThanOrEqual(12);
      expect(q2.line_count).toBeGreaterThanOrEqual(10);
      expect(q2.line_count).toBeLessThanOrEqual(12);
      expect(q3.line_count).toBeGreaterThanOrEqual(10);
      expect(q3.line_count).toBeLessThanOrEqual(12);
      expect(q1.difficulty).toBe('easy');
      expect(q2.mutashabihat.length).toBeGreaterThan(0);
      expect(q3.mutashabihat.length).toBeGreaterThan(0);
      expect(q2.mutashabihat[0].id).not.toBe(q3.mutashabihat[0].id);
    }

    // 11-20 Para mode: 35 sets fit cleanly inside Segment 1's 38 unique Q1 (lines 1-5) pages with 0 duplicates
    const runDecade2Clean = generateMarkazBatch(
      ctx,
      {
        markazCode: 'MKZ-1120',
        markazName: 'মারকায পারা ১১-২০',
        markazZone: 'চট্টগ্রাম',
        paraGroup: '11-20',
        setCount: 35,
        verificationPolicy: 'verified_only',
      },
      emptyUsageStats()
    );
    expect(runDecade2Clean.papers.length).toBe(35);
    expect(runDecade2Clean.auditScorecard.intraMarkazDuplicates).toBe(0);
    expect(runDecade2Clean.auditScorecard.redCount).toBe(0);

    // Requesting 60 sets in 11-20 exceeds the 38-page Q1 pool -> overflow MUST be flagged red
    const runDecade2Overflow = generateMarkazBatch(
      ctx,
      {
        markazCode: 'MKZ-1120-FULL',
        markazName: 'মারকায পারা ১১-২০ (ওভারফ্লো)',
        markazZone: 'চট্টগ্রাম',
        paraGroup: '11-20',
        setCount: 60,
        verificationPolicy: 'verified_only',
      },
      emptyUsageStats()
    );
    expect(runDecade2Overflow.papers.length).toBe(60);
    expect(runDecade2Overflow.auditScorecard.redCount).toBeGreaterThan(0);
  });

  it('2) two consecutive 60-set Markazs select least-used ranges from questionUsageStats instead of repeating Markaz 1', () => {
    const { ctx } = getRealVerifiedContext();

    const markaz1 = generateMarkazBatch(
      ctx,
      {
        markazCode: 'MKZ-A',
        markazName: 'মারকায ক',
        markazZone: 'ঢাকা',
        paraGroup: 'all_three',
        setCount: 60,
        verificationPolicy: 'verified_only',
      },
      emptyUsageStats()
    );

    const markaz1Ranges = new Set(markaz1.papers.flatMap((p) => p.usageRef.rangeKeys));
    // Simulate explicit approval & save committing usage stats
    const statsAfterMarkaz1 = markaz1.nextUsageStatsPreview;
    expect(statsAfterMarkaz1.lastMarkazId).toBe('MKZ-A');

    const markaz2 = generateMarkazBatch(
      ctx,
      {
        markazCode: 'MKZ-B',
        markazName: 'মারকায খ',
        markazZone: 'সিলেট',
        paraGroup: 'all_three',
        setCount: 60,
        previousMarkazId: statsAfterMarkaz1.lastMarkazId,
        verificationPolicy: 'verified_only',
      },
      statsAfterMarkaz1
    );

    expect(markaz2.papers.length).toBe(60);
    expect(markaz2.auditScorecard.intraMarkazDuplicates).toBe(0);

    const markaz2Ranges = markaz2.papers.flatMap((p) => p.usageRef.rangeKeys);
    const overlapWithMarkaz1 = markaz2Ranges.filter((r) => markaz1Ranges.has(r));

    // Most (or all) ranges selected for Markaz 2 must be fresh least-used ranges, not repeating Markaz 1
    expect(overlapWithMarkaz1.length).toBeLessThan(markaz2Ranges.length * 0.2);
  });

  it('3) deleting a saved set decrements questionUsageStats safely (clamped >= 0)', () => {
    const base = emptyUsageStats();
    const afterSave = incrementUsageStats(
      base,
      'MKZ-01',
      [
        { rangeKeys: ['2:180-184', '2:185-188'], mutashabihatIds: ['mut_1'] },
        { rangeKeys: ['2:180-184'], mutashabihatIds: ['mut_1', 'mut_2'] },
      ],
      '2026-12-21T00:00:00.000Z'
    );

    expect(afterSave.ranges['2:180-184'].totalCount).toBe(2);
    expect(afterSave.mutashabihat['mut_1'].totalCount).toBe(2);

    const afterOneDelete = decrementUsageStats(afterSave, [
      { rangeKeys: ['2:180-184'], mutashabihatIds: ['mut_1'] },
    ]);
    expect(afterOneDelete.ranges['2:180-184'].totalCount).toBe(1);
    expect(afterOneDelete.mutashabihat['mut_1'].totalCount).toBe(1);

    // Over-decrement must clamp cleanly at 0 (never negative)
    const afterOverDelete = decrementUsageStats(afterOneDelete, [
      { rangeKeys: ['2:180-184'], mutashabihatIds: ['mut_1'] },
      { rangeKeys: ['2:180-184'], mutashabihatIds: ['mut_1'] },
    ]);
    expect(afterOverDelete.ranges['2:180-184'].totalCount).toBe(0);
    expect(afterOverDelete.mutashabihat['mut_1'].totalCount).toBe(0);
  });

  it('4) arabicTrim uses unified 8+6 profile, handles "الا" (2:255), waqf marks, prefix collisions (max 10), spoiler guard, and preserves harakat', () => {
    // Default unified exam paper trim keeps 8 opening + 6 closing words (excluding waqf marks)
    const cleanLongAyah =
      'وَإِذْ قُلْنَا لِلْمَلَائِكَةِ اسْجُدُوا لِآدَمَ فَسَجَدُوا إِلَّا إِبْلِيسَ أَبَىٰ وَاسْتَكْبَرَ وَكَانَ مِنَ الْكَافِرِينَ وَقُلْنَا يَا آدَمُ اسْكُنْ أَنتَ وَزَوْجُكَ الْجَنَّةَ وَكُلَا مِنْهَا رَغَدًا حَيْثُ شِئْتُمَا';
    const defaultPaperRes = smartTrimForExamPaper(cleanLongAyah);
    expect(defaultPaperRes.wasTrimmed).toBe(true);
    expect(defaultPaperRes.openingPhrase.split(/\s+/).length).toBe(8);
    expect(defaultPaperRes.closingPhrase.split(/\s+/).length).toBe(6);

    // Ayat al-Kursi (2:255): must NOT stop opening phrase on إِلَّا or لَا
    const ayatAlKursi =
      'اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ ۚ لَا تَأْخُذُهُ سِنَةٌ وَلَا نَوْمٌ ۚ لَّهُ مَا فِي السَّمَاوَاتِ وَمَا فِي الْأَرْضِ ۗ مَن ذَا الَّذِي يَشْفَعُ عِندَهُ إِلَّا بِإِذْنِهِ ۚ يَعْلَمُ مَا بَيْنَ أَيْدِيهِمْ وَمَا خَلْفَهُمْ ۖ وَلَا يُحِيطُونَ بِشَيْءٍ مِّنْ عِلْمِهِ إِلَّا بِمَا شَاءَ ۚ وَسِعَ كُرْسِيُّهُ السَّمَاوَاتِ وَالْأَرْضَ ۖ وَلَا يَئُودُهُ حِفْظُهُمَا ۚ وَهُوَ الْعَلِيُّ الْعَظِيمُ';
    const kursi4Res = smartTrimArabicAyahsWithMeta(ayatAlKursi, {
      startWords: 4,
      endWords: 4,
      maxWordsPerSide: 7,
    });
    expect(kursi4Res.wasTrimmed).toBe(true);
    expect(kursi4Res.openingPhrase.endsWith('إِلَّا')).toBe(false);
    expect(kursi4Res.openingPhrase).toContain('هُوَ');

    const kursiDefaultRes = smartTrimForExamPaper(ayatAlKursi);
    expect(kursiDefaultRes.wasTrimmed).toBe(true);
    expect(kursiDefaultRes.openingPhrase.endsWith('لَا')).toBe(false);
    expect(kursiDefaultRes.openingPhrase).toContain('تَأْخُذُهُ');
    // Harakat/tashdid preserved intact
    expect(kursiDefaultRes.openingPhrase).toContain('اللَّهُ');
    expect(kursiDefaultRes.closingPhrase).toContain('الْعَظِيمُ');

    // Waqf marks must not inflate opening word count
    const waqfText =
      'وَإِذْ ۞ قُلْنَا ۚ لِلْمَلَائِكَةِ ۖ اسْجُدُوا لِآدَمَ فَسَجَدُوا إِلَّا إِبْلِيسَ أَبَىٰ وَاسْتَكْبَرَ وَكَانَ مِنَ الْكَافِرِينَ ۝';
    const waqfRes = smartTrimArabicAyahsWithMeta(waqfText, {
      startWords: 4,
      endWords: 4,
      maxWordsPerSide: 7,
    });
    expect(waqfRes.wasTrimmed).toBe(true);
    expect(waqfRes.openingPhrase).toContain('اسْجُدُوا');

    // Prefix Collision Check: extends opening words beyond 8 up to max 10 words
    const ayahA =
      'وَمِنَ النَّاسِ مَن يَقُولُ آمَنَّا بِاللَّهِ وَبِالْيَوْمِ الْآخِرِ وَمَا هُم بِمُؤْمِنِينَ يُخَادِعُونَ اللَّهَ وَالَّذِينَ آمَنُوا وَمَا يَخْدَعُونَ إِلَّا أَنفُسَهُمْ';
    const existingPrefix = extractNormalizedPrefix(
      'وَمِنَ النَّاسِ مَن يَقُولُ آمَنَّا بِاللَّهِ وَبِالْيَوْمِ الْآخِرِ وَمَا يَقُولُونَ',
      8
    );
    const collisionRes = smartTrimForExamPaper(ayahA, {
      existingOpeningPrefixes: [existingPrefix],
      maxCollisionStartWords: 10,
    });
    expect(collisionRes.prefixExtended).toBe(true);
    expect(collisionRes.openingPhrase.split(/\s+/).length).toBeGreaterThan(8);
    expect(collisionRes.openingPhrase.split(/\s+/).length).toBeLessThanOrEqual(10);

    // Mutashabihat Spoiler Guard (C4 Guard 2 & 4): never shrinks closing below 4 words;
    // when the forbidden 4-word phrase sits at the very end, keeps >= 4 clean words and flags spoilerConflict=true.
    const spoilerRes = smartTrimForExamPaper(ayahA, {
      forbiddenMutashabihatPhrases: ['وَمَا يَخْدَعُونَ إِلَّا أَنفُسَهُمْ'],
    });
    expect(spoilerRes.spoilerGuarded).toBe(true);
    expect(spoilerRes.spoilerConflict).toBe(true);
    const spoilerCloseWords = spoilerRes.closingPhrase.split(/\s+/).filter(Boolean);
    expect(spoilerCloseWords.length).toBeGreaterThanOrEqual(4);
  });

  it('5) crash-safe resume skips already-existing deterministic docIds and halts on PERMISSION_DENIED collision', async () => {
    const items = [
      { docId: 'uowner123_mkz_A_0001_M01', payload: 1 },
      { docId: 'uowner123_mkz_A_0002_M01', payload: 2 },
      { docId: 'uowner123_mkz_A_0003_M01', payload: 3 },
      { docId: 'uowner123_mkz_A_0004_M01', payload: 4 },
    ];
    const existingInFirestore = new Set([
      'uowner123_mkz_A_0001_M01',
      'uowner123_mkz_A_0002_M01',
    ]);

    // With allow get permitting resource == null, missing docs cleanly return false
    const res = await skipExistingDocIds(items, async (docId) =>
      existingInFirestore.has(docId)
    );
    expect(res.alreadyThere).toEqual([
      'uowner123_mkz_A_0001_M01',
      'uowner123_mkz_A_0002_M01',
    ]);
    expect(res.missing.map((m) => m.docId)).toEqual([
      'uowner123_mkz_A_0003_M01',
      'uowner123_mkz_A_0004_M01',
    ]);

    // PERMISSION_DENIED now signals a cross-owner collision or rules denial and must halt
    await expect(
      skipExistingDocIds(items, async (docId) => {
        if (docId === 'uowner123_mkz_A_0003_M01') {
          throw new Error('PERMISSION_DENIED on cross-owner doc');
        }
        return existingInFirestore.has(docId);
      })
    ).rejects.toThrow(/PERMISSION_DENIED/);
  });

  it('6) supports all three 20-Para groups (p20_12, p20_23, p20_13) with 2:1 / 1:2 decade balance and 0 duplicates', () => {
    const { ctx } = getRealVerifiedContext();
    const cases = [
      { paraGroup: 'p20_12' as const, allowed: new Set(['1-10', '11-20']), label: '১-২০' },
      { paraGroup: 'p20_23' as const, allowed: new Set(['11-20', '21-30']), label: '১১-৩০' },
      { paraGroup: 'p20_13' as const, allowed: new Set(['1-10', '21-30']), label: '১-১০ - ২১-৩০' },
    ];

    for (const tc of cases) {
      const res = generateMarkazBatch(
        ctx,
        {
          markazCode: `MKZ-${tc.paraGroup}`,
          markazName: `মারকায ${tc.label}`,
          markazZone: 'নরসিংদী সদর',
          paraGroup: tc.paraGroup,
          paraGroupLabel: tc.label,
          setCount: 10,
          verificationPolicy: 'verified_only',
        },
        emptyUsageStats()
      );

      expect(res.papers.length).toBe(10);
      expect(res.auditScorecard.intraMarkazDuplicates).toBe(0);
      expect(res.auditScorecard.redCount).toBe(0);

      let ratio21 = 0;
      let ratio12 = 0;
      res.papers.forEach((p) => {
        const decs = p.selected.questions.map((q) => q.decade);
        expect(decs.every((d) => tc.allowed.has(d))).toBe(true);
        const [firstDec, secondDec] = Array.from(tc.allowed);
        const firstCount = decs.filter((d) => d === firstDec).length;
        const secondCount = decs.filter((d) => d === secondDec).length;
        if (firstCount === 2 && secondCount === 1) ratio21++;
        else if (firstCount === 1 && secondCount === 2) ratio12++;
        else throw new Error(`Unexpected decade balance ${firstCount}:${secondCount}`);
        expect(p.selected.history_records[0].marhala).toBe('বিশ পারা');
      });
      // Exact 50/50 balance preserved across the batch after anti-cluster reordering
      expect(ratio21).toBe(5);
      expect(ratio12).toBe(5);
    }
  });

  it('7) forbids closing snippet from starting with من/عن/في/إلى/على/حتى/ثم, supports Surah lookup, and slices partial ayahs', () => {
    const forbiddenParticles = ['مِنْ', 'عَنْ', 'فِي', 'إِلَى', 'إلى', 'عَلَى', 'حَتَّى', 'ثُمَّ'];

    // A. Standard pull-back & tight maxWordsPerSide forward-skip guarantee
    for (const p of forbiddenParticles) {
      const sample = `كِتَابٌ أُنزِلَ إِلَيْكَ مُبَارَكٌ لِيَدَّبَّرُوا آيَاتِهِ وَلِيَتَذَكَّرَ أُولُو الْأَلْبَابِ ${p} قَوْمٍ يَعْقِلُونَ بِرَحْمَةٍ`;
      // Case 1: tight cap forces forward advance past particle
      const tight = smartTrimArabicAyahsWithMeta(sample, {
        startWords: 4,
        endWords: 4,
        maxWordsPerSide: 4,
      });
      expect(tight.wasTrimmed).toBe(true);
      expect(tight.closingPhrase.split(' ')[0]).not.toBe(p);
      expect(tight.closingPhrase.startsWith('قَوْمٍ')).toBe(true);

      // Case 2: roomy cap pulls backward to a clean word before the particle
      const roomy = smartTrimArabicAyahsWithMeta(sample, {
        startWords: 4,
        endWords: 4,
        maxWordsPerSide: 7,
      });
      expect(roomy.wasTrimmed).toBe(true);
      expect(roomy.closingPhrase.split(' ')[0]).not.toBe(p);
      expect(roomy.closingPhrase).toContain(p);
    }

    // B. Even after Mutashabihat spoiler guard, closing snippet must not start with a dangling particle
    const spoilerSample =
      'وَقَالُوا الْحَمْدُ لِلَّهِ الَّذِي صَدَقَنَا وَعْدَهُ وَأَوْرَثَنَا الْأَرْضَ نَتَبَوَّأُ مِنْهَا حَيْثُ نَشَاءُ فَنِعْمَ أَجْرُ الْعَامِلِينَ';
    const spoilerRes = smartTrimArabicAyahs(spoilerSample, {
      startWords: 4,
      endWords: 6,
      maxWordsPerSide: 7,
      forbiddenMutashabihatPhrases: ['نَتَبَوَّأُ مِنْهَا'],
    });
    const afterEllipsis = spoilerRes.split(' ... ')[1] || '';
    expect(afterEllipsis.length).toBeGreaterThan(0);
    expect(afterEllipsis.split(' ')[0]).not.toBe('مِنْ');
    expect(afterEllipsis.split(' ')[0]).not.toBe('فِي');

    // C. Surah start print page lookup on the real 15-line Indo-Pak Mushaf
    const rawMushaf = loadJson<MushafDataset>('data/mushaf_15line_full.json');
    expect(findSurahStartPrintPage(rawMushaf, 1)).toBe(2);
    expect(findSurahStartPrintPage(rawMushaf, 2)).toBe(3);
    const yaseenPage = findSurahStartPrintPage(rawMushaf, 36);
    expect(yaseenPage).not.toBeNull();
    expect(yaseenPage!).toBeGreaterThan(400);

    // D. Partial-ayah single and cross-ayah word-range slicing preserves harakat
    const ayah1 = 'اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ';
    const ayah2 = 'لَا تَأْخُذُهُ سِنَةٌ وَلَا نَوْمٌ';
    const mockTexts = {
      2: [
        { surah: 2, ayah: 255, arabic: ayah1 },
        { surah: 2, ayah: 256, arabic: ayah2 },
      ],
    };

    const singlePartial = computeWordSelectionMetrics(
      rawMushaf,
      {
        start: { surah: 2, ayah: 255, wordIndex: 2 },
        end: { surah: 2, ayah: 255, wordIndex: 5 },
      },
      mockTexts
    );
    expect(singlePartial.fullText).toBe('إِلَٰهَ إِلَّا هُوَ الْحَيُّ');
    expect(singlePartial.wordCount).toBe(4);
    expect(singlePartial.isPartialStart).toBe(true);
    expect(singlePartial.isPartialEnd).toBe(true);

    const crossAyahPartial = computeWordSelectionMetrics(
      rawMushaf,
      {
        start: { surah: 2, ayah: 255, wordIndex: 5 },
        end: { surah: 2, ayah: 256, wordIndex: 2 },
      },
      mockTexts
    );
    expect(crossAyahPartial.fullText).toBe('الْحَيُّ الْقَيُّومُ ۝ لَا تَأْخُذُهُ سِنَةٌ');
    expect(crossAyahPartial.wordCount).toBe(5);
    expect(crossAyahPartial.isPartialStart).toBe(true);
    expect(crossAyahPartial.isPartialEnd).toBe(true);
  });
});

// Keep references used without warning
void loadDefaultMutashabihatDataset;
void loadFullMushafDataset;
