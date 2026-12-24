import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  getExactDuplicateAyahStats,
  getSurahOpeningPrefixMinWords,
  isAllowedQuestionStart,
  isExactDuplicateStartAyah,
} from '../../utils/duplicateStartGuard';
import { extractNormalizedPrefix, smartTrimForExamPaper } from '../../utils/arabicTrim';
import { buildMushafIndex } from '../../utils/mushafDataStore';
import { DEFAULT_ELIGIBLE_RANGE } from '../lib/examPreFlightEngine';
import {
  createPolicyEngineContext,
  isSurahAyahEligible,
} from '../../utils/questionSelectionEngine';
import { generateMarkazBatch } from '../../utils/markazFairnessEngine';
import { emptyUsageStats } from '../../utils/questionUsageStatsStore';
import type { MushafDataset, MutashabihatDataset } from '../../utils/mushafTypes';

function loadJson<T>(relPath: string): T {
  return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')) as T;
}

describe('Exact-Duplicate Start Guard & Surah-Start Rendered Prefix Guard', () => {
  it('blocks mid-surah duplicates, allows unique ayahs, and allows surah starts (ayah 1)', () => {
    const stats = getExactDuplicateAyahStats();
    expect(stats.totalAyahsScanned).toBe(6236);
    expect(stats.totalGroups).toBe(96);
    expect(stats.totalDuplicateAyahs).toBe(276);
    expect(stats.totalSurahOpeningCollisionGroups).toBe(2);
    expect(stats.totalCollidingSurahs).toBe(4);

    // 1. Blocked mid-surah exact duplicates (from_ayah > 1)
    const blockedMidSurah: Array<[number, number]> = [
      [26, 107], // إني لكم رسول أمين
      [26, 108], // فاتقوا الله وأطيعون
      [26, 125], // إني لكم رسول أمين
      [26, 126], // فاتقوا الله وأطيعون
      [54, 17],  // ولقد يسرنا القرآن للذكر فهل من مدكر
      [55, 13],  // فبأي آلاء ربكما تكذبان
      [77, 15],  // ويل يومئذ للمكذبين
    ];
    for (const [s, a] of blockedMidSurah) {
      expect(isExactDuplicateStartAyah(s, a)).toBe(true);
      expect(isAllowedQuestionStart(s, a)).toBe(false);
    }

    // 2. Allowed unique ayahs
    expect(isExactDuplicateStartAyah(1, 1)).toBe(false);
    expect(isAllowedQuestionStart(1, 1)).toBe(true);
    expect(isExactDuplicateStartAyah(2, 255)).toBe(false);
    expect(isAllowedQuestionStart(2, 255)).toBe(true);

    // 3. Surah-start exception: Huruf Muqatta'at openings allowed via rendered prefix
    for (const surah of [2, 3, 26, 45, 46]) {
      expect(isExactDuplicateStartAyah(surah, 1)).toBe(true); // ayah 1 alone repeats
      expect(isAllowedQuestionStart(surah, 1)).toBe(true);   // ALLOWED as surah start!
      expect(getSurahOpeningPrefixMinWords(surah)).toBe(8);  // unique within 8 words
    }

    // Verify rendered 8-word openings for Muqatta'at surahs are distinct
    const muqattaatOpenings = [
      'الۤمۤ ۝ ذٰلِكَ ٱلۡكِتَٰبُ لَا رَیۡبَ فِیهِ هُدࣰى لِّلۡمُتَّقِینَ ٱلَّذِینَ یُؤۡمِنُونَ', // 2:1+
      'الۤمۤ ۝ ٱللَّهُ لَاۤ إِلَٰهَ إِلَّا هُوَ ٱلۡحَیُّ ٱلۡقَیُّومُ نَزَّلَ عَلَیۡكَ',          // 3:1+
      'طسۤمۤ ۝ تِلۡكَ ءَایَٰتُ ٱلۡكِتَٰبِ ٱلۡمُبِینِ لَعَلَّكَ بَٰخِعࣱ نَّفۡسَكَ',              // 26:1+
      'حمۤ ۝ تَنزِیلُ ٱلۡكِتَٰبِ مِنَ ٱللَّهِ ٱلۡعَزِیزِ ٱلۡحَكِیمِ إِنَّ فِی',                 // 45:1+
      'حمۤ ۝ تَنزِیلُ ٱلۡكِتَٰبِ مِنَ ٱللَّهِ ٱلۡعَزِیزِ ٱلۡحَكِیمِ مَا خَلَقۡنَا',             // 46:1+
    ];
    const renderedMuq = muqattaatOpenings.map((txt) => extractNormalizedPrefix(txt, 8));
    expect(new Set(renderedMuq).size).toBe(5);
  });

  it('auto-extends surah-opening collisions (59/61 -> 12 words, 62/64 -> 9 words) and preserves manual trims', () => {
    expect(getSurahOpeningPrefixMinWords(59)).toBe(12);
    expect(getSurahOpeningPrefixMinWords(61)).toBe(12);
    expect(getSurahOpeningPrefixMinWords(62)).toBe(9);
    expect(getSurahOpeningPrefixMinWords(64)).toBe(9);

    // 59:1+2 vs 61:1+2 (collide at 8..11 words, diverge at word 12)
    const s59 =
      'سَبَّحَ لِلَّهِ مَا فِی ٱلسَّمَـٰوَ\u200Aٰ\u2060تِ وَمَا فِی ٱلۡأَرۡضِۖ وَهُوَ ٱلۡعَزِیزُ ٱلۡحَكِیمُ ۝ هُوَ ٱلَّذِیۤ أَخۡرَجَ ٱلَّذِینَ كَفَرُوا۟ مِنۡ أَهۡلِ ٱلۡكِتَـٰبِ مِن دِیَـٰرِهِمۡ لِأَوَّلِ ٱلۡحَشۡرِ مَا ظَنَنتُمۡ أَن یَخۡرُجُوا۟';
    const s61 =
      'سَبَّحَ لِلَّهِ مَا فِی ٱلسَّمَـٰوَ\u200Aٰ\u2060تِ وَمَا فِی ٱلۡأَرۡضِۖ وَهُوَ ٱلۡعَزِیزُ ٱلۡحَكِیمُ ۝ یَـٰۤأَیُّهَا ٱلَّذِینَ ءَامَنُوا۟ لِمَ تَقُولُونَ مَا لَا تَفۡعَلُونَ كَبُرَ مَقۡتًا عِندَ ٱللَّهِ أَن تَقُولُوا۟ مَا لَا تَفۡعَلُونَ';
    const t59 = smartTrimForExamPaper(s59, { surahNumber: 59, fromAyah: 1 });
    const t61 = smartTrimForExamPaper(s61, { surahNumber: 61, fromAyah: 1 });
    expect(t59.prefixExtended).toBe(true);
    expect(t61.prefixExtended).toBe(true);
    expect(t59.openingPhrase).not.toBe(t61.openingPhrase);
    expect(t59.openingPhrase.split(' ').filter((w) => !/^۝$/.test(w)).length).toBeGreaterThanOrEqual(12);
    expect(t59.openingPhrase.split(' ').filter((w) => !/^۝$/.test(w)).length).toBeLessThanOrEqual(16);
    expect(t61.openingPhrase.split(' ').filter((w) => !/^۝$/.test(w)).length).toBeLessThanOrEqual(16);

    // 62:1+2 vs 64:1+2 (collide at 8 words, diverge at word 9)
    const s62 =
      'یُسَبِّحُ لِلَّهِ مَا فِی ٱلسَّمَـٰوَ\u200Aٰ\u2060تِ وَمَا فِی ٱلۡأَرۡضِ ٱلۡمَلِكِ ٱلۡقُدُّوسِ ٱلۡعَزِیزِ ٱلۡحَكِیمِ ۝ هُوَ ٱلَّذِی بَعَثَ فِی ٱلۡأُمِّیِّـۧنَ رَسُولࣰا مِّنۡهُمۡ یَتۡلُوا۟ عَلَیۡهِمۡ ءَایَـٰتِهِۦ وَیُزَكِّیهِمۡ';
    const s64 =
      'یُسَبِّحُ لِلَّهِ مَا فِی ٱلسَّمَـٰوَ\u200Aٰ\u2060تِ وَمَا فِی ٱلۡأَرۡضِۖ لَهُ ٱلۡمُلۡكُ وَلَهُ ٱلۡحَمۡدُۖ وَهُوَ عَلَىٰ كُلِّ شَیۡءࣲ قَدِیرٌ ۝ هُوَ ٱلَّذِی خَلَقَكُمۡ فَمِنكُمۡ كَافِرࣱ وَمِنكُم مُّؤۡمِنࣱۚ وَٱللَّهُ بِمَا تَعۡمَلُونَ بَصِیرٌ';
    const t62 = smartTrimForExamPaper(s62, { surahNumber: 62, fromAyah: 1 });
    const t64 = smartTrimForExamPaper(s64, { surahNumber: 64, fromAyah: 1 });
    expect(t62.prefixExtended).toBe(true);
    expect(t64.prefixExtended).toBe(true);
    expect(t62.openingPhrase).not.toBe(t64.openingPhrase);
    expect(t62.openingPhrase).toContain('ٱلۡمَلِكِ');
    expect(t64.openingPhrase).toContain('لَهُ');

    // Manual trim protection: text already containing `...` must never be re-trimmed
    const manual = 'سَبَّحَ لِلَّهِ مَا فِی ... وَهُوَ ٱلۡعَزِیزُ ٱلۡحَكِیمُ';
    const manualRes = smartTrimForExamPaper(manual, { surahNumber: 59, fromAyah: 1 });
    expect(manualRes.wasTrimmed).toBe(false);
    expect(manualRes.text).toBe(manual);
  });

  it('enforces zero mid-surah duplicate starts across 1-10, 11-20, 21-30, and p30 under verified_only', () => {
    const mushaf = loadJson<MushafDataset>('data/mushaf_15line_full.json');
    const mut = loadJson<MutashabihatDataset>('data/mutashabihat_db.json');
    expect(mushaf.verified).toBe(true);

    // Log candidate starts skipped/shifted per decade
    const idx = buildMushafIndex(mushaf);
    const skippedByDecade: Record<'1-10' | '11-20' | '21-30', number> = {
      '1-10': 0,
      '11-20': 0,
      '21-30': 0,
    };
    idx.surahAyahs.forEach((ayahs, surah) => {
      for (const a of ayahs) {
        if (!isSurahAyahEligible(surah, a, DEFAULT_ELIGIBLE_RANGE)) continue;
        if (!isAllowedQuestionStart(surah, a)) {
          const occs = idx.ayahOccurrences.get(`${surah}:${a}`) || [];
          const dec = occs[0]?.decade;
          if (dec) {
            skippedByDecade[dec]++;
          }
        }
      }
    });
    console.log('[Exact-Duplicate Guard] Blocked mid-surah candidate starts by decade:', skippedByDecade);

    const ctx = createPolicyEngineContext(mushaf, mut, {
      verificationPolicy: 'verified_only',
      targetMinLines: 10,
      targetMaxLines: 12,
    });

    for (const decade of ['1-10', '11-20', '21-30'] as const) {
      const pool = ctx.candidatesByDecade.get(decade) || [];
      expect(pool.length).toBeGreaterThan(0);
      for (const c of pool) {
        if (c.from_ayah > 1) {
          expect(isExactDuplicateStartAyah(c.surah_number, c.from_ayah)).toBe(false);
        }
      }
    }

    const modes = [
      { paraGroup: '1-10' as const, setCount: 25 },
      { paraGroup: '11-20' as const, setCount: 25 },
      { paraGroup: '21-30' as const, setCount: 20 },
      { paraGroup: 'all_three' as const, setCount: 50 },
    ];

    for (const m of modes) {
      const res = generateMarkazBatch(
        ctx,
        {
          markazCode: `PREFIXGUARD-${m.paraGroup}`,
          markazName: `Prefix Guard ${m.paraGroup}`,
          markazZone: 'নরসিংদী সদর',
          paraGroup: m.paraGroup,
          setCount: m.setCount,
          verificationPolicy: 'verified_only',
        },
        emptyUsageStats()
      );
      expect(res.papers.length).toBe(m.setCount);
      for (const p of res.papers) {
        for (const q of p.selected.questions) {
          expect(isAllowedQuestionStart(q.surah_number, q.from_ayah)).toBe(true);
          if (q.from_ayah > 1) {
            expect(isExactDuplicateStartAyah(q.surah_number, q.from_ayah)).toBe(false);
          }
        }
      }
      expect(res.auditScorecard.redCount).toBe(0);
    }
  });
});
