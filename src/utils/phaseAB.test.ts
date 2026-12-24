import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SURAH_CACHE_SCHEMA_VERSION,
  clearSurahCache,
  getCachedSurahVerses,
  prefetchSurahs,
  setCachedSurahVersesForTest,
  setOfflineQulEnabledForTest,
} from '../../utils/quranApiService';
import { splitStartEndArabic, toQuestionPaperProps } from '../../utils/paperPrintAdapter';
import { validatePapersBeforePrint } from '../../utils/printValidation';
import { buildPdfExportChunks, exportPdfChunksSequentially } from '../../utils/batchPdfService';
import {
  extractNormalizedPrefix,
  smartTrimArabicAyahsWithMeta,
  smartTrimForExamPaper,
} from '../../utils/arabicTrim';
import { QuestionPaperPrintView } from '../components/QuestionPaperPrintView';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Phase A: Surah Cache Versioning, Adapter, Validation & PDF Status Gating', () => {
  it('supports schemaVersion-backed surah cache clear and failed-surah retry', async () => {
    expect(SURAH_CACHE_SCHEMA_VERSION).toBeGreaterThanOrEqual(1);
    setCachedSurahVersesForTest(1, [{ ayah: 1, arabic: 'بِسْمِ اللّٰهِ' }]);
    expect(getCachedSurahVerses(1)).toHaveLength(1);

    await clearSurahCache();
    expect(getCachedSurahVerses(1)).toBeNull();

    // First attempt fails for surah 114, succeeds for surah 113 (exact 5 ayahs per W7 cache integrity)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/surah/114/')) {
        return new Response('server error', { status: 500 });
      }
      return new Response(
        JSON.stringify({
          code: 200,
          data: {
            ayahs: Array.from({ length: 5 }, (_, idx) => ({
              numberInSurah: idx + 1,
              text: idx === 0 ? 'قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ' : `آية ${idx + 1}`,
            })),
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    setOfflineQulEnabledForTest(false);
    try {
      const firstPass = await prefetchSurahs([113, 114], 2);
      expect(firstPass.failedSurahs).toEqual([114]);
      expect(getCachedSurahVerses(113)).not.toBeNull();
      expect(getCachedSurahVerses(114)).toBeNull();

      // Retry ONLY failed surah 114 now that network recovered (exact 6 ayahs per W7 cache integrity)
      fetchSpy.mockImplementation(async () =>
        new Response(
          JSON.stringify({
            code: 200,
            data: {
              ayahs: Array.from({ length: 6 }, (_, idx) => ({
                numberInSurah: idx + 1,
                text: idx === 0 ? 'قُلْ أَعُوذُ بِرَبِّ النَّاسِ' : `آية ${idx + 1}`,
              })),
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const retryPass = await prefetchSurahs(firstPass.failedSurahs, 2);
      expect(retryPass.failedSurahs).toEqual([]);
      expect(getCachedSurahVerses(114)?.[0].arabic).toContain('النَّاسِ');

      await clearSurahCache();
    } finally {
      setOfflineQulEnabledForTest(true);
    }
  });

  it('preserves >3 questions, cross-surah/cross-page ranges, and short untrimmed ayahs without forcing -----', () => {
    const props = toQuestionPaperProps({
      id: 'paper_multi_4',
      marhala: 'দশ পারা',
      paraGroup: '১–১০',
      markaz: 'নরসিংদী সদর',
      madrasa: 'M01',
      madrasaName: 'দারুল উলুম',
      examTitle: '',
      quranQuestions: [
        { id: 1, surah: '2, 3', ayat: '284-286, 1-5', page: '49-50', text: 'لِلَّهِ مَا فِي السَّمَاوَاتِ ... هُمْ يُوقِنُونَ' },
        { id: 2, surah: '112', ayat: '1-4', page: '604', text: 'قُلْ هُوَ اللَّهُ أَحَدٌ' }, // short, untrimmed
        { id: 3, surah: '113', ayat: '1-5', page: '604', text: 'قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ' },
        { id: 4, surah: '114', ayat: '1-6', page: '605', text: 'قُلْ أَعُوذُ بِرَبِّ النَّاسِ' },
      ],
      tajweedQuestionIds: [],
      duaMasalaQuestionIds: [],
      tajweedSnapshot: [],
      duaMasalaSnapshot: [],
    });

    // No slice(0, 3) truncation
    expect(props.questions).toHaveLength(4);
    expect(props.questions[0].surahLabel).toBe('2, 3');
    expect(props.questions[0].pageLabel).toBe('49-50');
    expect(props.questions[0].isTrimmed).toBe(true);

    // Short untrimmed ayah: no forced ----- separator and passes validation
    expect(props.questions[1].endText).toBe('');
    expect(props.questions[1].isTrimmed).toBe(false);
    expect(validatePapersBeforePrint([props]).valid).toBe(true);

    const html = renderToStaticMarkup(React.createElement(QuestionPaperPrintView, props));
    expect(html).toContain('৪ নং প্রশ্ন:');
    expect(html).toContain('সূরা নং: ২, ৩');
    expect(html).toContain('পৃষ্ঠা নং: ৪৯-৫০');
    // Only Q1 (trimmed) has ----- gap; Q2, Q3, Q4 (short untrimmed) do not
    expect((html.match(/class="tanjim-gap"/g) || []).length).toBe(1);
  });

  it('produces unique chunk filenames and returns status=error when PDF input fails validation', async () => {
    const chunks = buildPdfExportChunks(
      [
        {
          id: 'p1',
          marhala: 'দশ পারা',
          paraGroup: '১–১০',
          markaz: 'কেন্দ্র ক',
          madrasa: 'A',
          madrasaName: 'মাদরাসা ক',
          examTitle: '',
          quranQuestions: [{ id: 1, surah: '2', ayat: '1-5', page: '3', text: 'الم' }],
          tajweedQuestionIds: [],
          duaMasalaQuestionIds: [],
          tajweedSnapshot: [],
          duaMasalaSnapshot: [],
        },
        {
          id: 'p2',
          marhala: 'দশ পারা',
          paraGroup: '১–১০',
          markaz: 'কেন্দ্র খ',
          madrasa: 'B',
          madrasaName: 'মাদরাসা খ',
          examTitle: '',
          quranQuestions: [{ id: 1, surah: '2', ayat: '6-10', page: '4', text: 'إِنَّ الَّذِينَ' }],
          tajweedQuestionIds: [],
          duaMasalaQuestionIds: [],
          tajweedSnapshot: [],
          duaMasalaSnapshot: [],
        },
      ],
      { mode: 'by_markaz', chunkSize: 50 }
    );
    const fileNames = new Set(chunks.map((c) => c.fileName));
    expect(fileNames.size).toBe(chunks.length);

    const brokenChunks = [
      {
        chunkIndex: 0,
        fileName: 'broken.pdf',
        label: 'broken',
        papers: [
          {
            id: 'bad',
            marhala: 'দশ পারা',
            paraGroup: '১–১০',
            markaz: 'টেস্ট',
            madrasa: 'T',
            madrasaName: 'টেস্ট',
            examTitle: '',
            quranQuestions: [
              { id: 1, surah: '60', ayat: '4-7', page: '549', text: '[সূরা ৬০ — আরবি টেক্সট লোড হয়নি]' },
            ],
            tajweedQuestionIds: [],
            duaMasalaQuestionIds: [],
            tajweedSnapshot: [],
            duaMasalaSnapshot: [],
          },
        ],
      },
    ];
    const progress = await exportPdfChunksSequentially(brokenChunks, { onProgress: () => {} });
    expect(progress.status).toBe('error');
  });
});

describe('Phase B: Unified 8+6 Auto-Trim Engine & Priority Safety (068702b API)', () => {
  it('uses 8+6 default profile, protects الا from dangling end, and extends on prefix collision', () => {
    const longVerse =
      'وَإِذْ قُلْنَا لِلْمَلَائِكَةِ اسْجُدُوا لِآدَمَ فَسَجَدُوا إِلَّا إِبْلِيسَ أَبَىٰ وَاسْتَكْبَرَ وَكَانَ مِنَ الْكَافِرِينَ وَقُلْنَا يَا آدَمُ اسْكُنْ أَنتَ وَزَوْجُكَ الْجَنَّةَ وَكُلَا مِنْهَا رَغَدًا حَيْثُ شِئْتُمَا';

    const first = smartTrimForExamPaper(longVerse);
    expect(first.wasTrimmed).toBe(true);
    expect(first.openingPhrase.split(' ').length).toBe(8);
    expect(first.openingPhrase.endsWith('إِلَّا')).toBe(false);
    expect(first.closingPhrase.split(' ').length).toBe(6);

    // Prefix collision extends opening phrase beyond 8 words (up to max 10)
    const prefix = extractNormalizedPrefix(longVerse, 8);
    const second = smartTrimForExamPaper(longVerse, { existingOpeningPrefixes: [prefix] });
    expect(second.prefixExtended).toBe(true);
    expect(second.openingPhrase.split(' ').length).toBeGreaterThan(8);
    expect(second.openingPhrase.split(' ').length).toBeLessThanOrEqual(10);

    // Explicit test where word 8 itself IS إِلَّا -> expands opening to 9 words
    const illaAtWord8 =
      'الْحَمْدُ وَإِذْ قُلْنَا لِلْمَلَائِكَةِ اسْجُدُوا لِآدَمَ فَسَجَدُوا إِلَّا إِبْلِيسَ أَبَىٰ وَاسْتَكْبَرَ وَكَانَ مِنَ الْكَافِرِينَ وَقُلْنَا يَا آدَمُ اسْكُنْ أَنتَ وَزَوْجُكَ الْجَنَّةَ';
    const illaRes = smartTrimForExamPaper(illaAtWord8);
    expect(illaRes.openingPhrase.split(' ').length).toBe(9);
    expect(illaRes.openingPhrase.endsWith('إِلَّا')).toBe(false);
  });

  it('never starts closing snippet with forbidden particles (من/عن/في/على/إلى/حتى/ثم) even after spoiler guard', () => {
    const textWithSpoilerAndParticle =
      'يَا أَيُّهَا الَّذِينَ آمَنُوا اتَّقُوا اللَّهَ حَقَّ تُقَاتِهِ وَلَا تَمُوتُنَّ إِلَّا وَأَنْتُمْ مُسْلِمُونَ وَاعْتَصِمُوا بِحَبْلِ اللَّهِ جَمِيعًا وَلَا تَفَرَّقُوا وَاذْكُرُوا نِعْمَتَ اللَّهِ عَلَيْكُمْ مِنْ بَعْدِ مَا أَنْعَمَ اللَّهُ عَلَيْكُمْ';

    const res = smartTrimForExamPaper(textWithSpoilerAndParticle, {
      forbiddenMutashabihatPhrases: ['نِعْمَتَ اللَّهِ عَلَيْكُمْ'],
    });

    expect(res.wasTrimmed).toBe(true);
    const firstClosing = res.closingPhrase.split(' ')[0];
    expect(firstClosing).not.toBe('مِنْ');
    expect(res.closingPhrase).not.toContain('نِعْمَتَ اللَّهِ عَلَيْكُمْ');
  });

  it('keeps short ranges untrimmed and preserves manual 2-part override verbatim', () => {
    const nineWords =
      'الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ الرَّحْمَٰنِ الرَّحِيمِ مَالِكِ يَوْمِ الدِّينِ';
    const shortRes = smartTrimArabicAyahsWithMeta(nineWords);
    expect(shortRes.wasTrimmed).toBe(false);
    expect(shortRes.text).toBe(nineWords);

    const manualSplit = splitStartEndArabic('بِسْمِ اللَّهِ الرَّحْمَٰنِ ... وَالضُّحَىٰ وَاللَّيْلِ');
    expect(manualSplit.isTrimmed).toBe(true);
    expect(manualSplit.startText).toBe('بِسْمِ اللَّهِ الرَّحْمَٰنِ');
    expect(manualSplit.endText).toBe('وَالضُّحَىٰ وَاللَّيْلِ');
  });
});
