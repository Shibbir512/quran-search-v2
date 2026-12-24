import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TANJIM_LOGO_DATA_URI } from './printAssets';
import { normalizeArabicWordWhitespace, smartTrimArabicAyahsWithMeta } from '../../utils/arabicTrim';
import { validatePapersBeforePrint } from '../../utils/printValidation';
import {
  assertPaperFollowsThreeThirdsAndOrder,
  buildAllDivisionSegments,
} from '../lib/divisionSegments';
import { toPrintPageNumber } from '../../utils/quranData';

describe('5 Print & Data Fixes Verification', () => {
  it('(1) separates balanced window.print() CSS from .is-html2canvas-export hacks', () => {
    const css = fs.readFileSync(
      path.resolve(process.cwd(), 'src/styles/questionPaperPrint.css'),
      'utf8'
    );

    const pillRule = css.match(/^\.tanjim-exam-pill\s*\{[^}]*\}/m)?.[0] ?? '';
    expect(pillRule).toContain('padding: 1.3mm 6mm;');
    expect(pillRule).toContain('line-height: 1.25;');

    const pillTextRule = css.match(/^\.tanjim-exam-pill-text\s*\{[^}]*\}/m)?.[0] ?? '';
    expect(pillTextRule).toContain('top: 0;');

    const exportPillRule = css.match(/\.is-html2canvas-export \.tanjim-exam-pill\s*\{[^}]*\}/)?.[0] ?? '';
    expect(exportPillRule).toContain('padding: 0.3mm 6mm 2.7mm;');

    const exportTextRule = css.match(/\.is-html2canvas-export \.tanjim-exam-pill-text\s*\{[^}]*\}/)?.[0] ?? '';
    expect(exportTextRule).toContain('top: -3px;');

    const exportSecRule = css.match(/\.is-html2canvas-export \.sec-title-row\s*\{[^}]*\}/)?.[0] ?? '';
    expect(exportSecRule).toContain('padding: 1.2mm 0 3mm;');
  });

  it('(2) bundles Tanjim logo as inline base64 PNG data URI with crisp watermark print opacity', () => {
    expect(TANJIM_LOGO_DATA_URI.startsWith('data:image/png;base64,')).toBe(true);
    expect(TANJIM_LOGO_DATA_URI.length).toBeGreaterThan(1000);

    const css = fs.readFileSync(
      path.resolve(process.cwd(), 'src/styles/questionPaperPrint.css'),
      'utf8'
    );
    const wmRule = css.match(/\.watermark\s*\{[^}]*\}/)?.[0] ?? '';
    expect(wmRule).toContain('opacity: 0.055;');
    expect(wmRule).toContain('print-color-adjust: exact;');
  });

  it('(3) blocks papers with missing or fallback Arabic error text from printing/exporting', () => {
    const brokenPaper = {
      serialNo: 18,
      markaz: 'টেস্ট মারকায',
      questions: [
        {
          number: 1,
          surahNo: 60,
          ayahRange: '4-7',
          startText: '[সূরা ৬০, আয়াত ৪-৭',
          endText: 'আরবি টেক্সট লোড হয়নি]',
        },
      ],
    };

    const res = validatePapersBeforePrint([brokenPaper]);
    expect(res.valid).toBe(false);
    expect(res.issues).toHaveLength(1);
    expect(res.summaryBn).toContain('60:4-7');

    const validPaper = {
      serialNo: 1,
      markaz: 'টেস্ট মারকায',
      quranQuestions: [
        {
          id: 1,
          surah: '50',
          ayat: '9-19',
          text: 'وَنَزَّلْنَا مِنَ السَّمَاءِ مَاءً مُبَارَكًا ... ذَٰلِكَ مَا كُنْتَ مِنْهُ تَحِيدُ',
        },
      ],
    };
    expect(validatePapersBeforePrint([validPaper]).valid).toBe(true);
  });

  it('(4) preserves intra-word Indo-Pak hair space (U+200A) around dagger alif so Surah 38:57-66 never splits mid-word', () => {
    const surah38Sample =
      'هَـٰذَا فَلۡیَذُوقُوهُ حَمِیمࣱ وَغَسَّاقࣱ ۝ وَءَاخَرُ مِن شَكۡلِهِۦۤ أَزۡوَ\u200A\u0670\u2060جٌ ۝ هَـٰذَا فَوۡجࣱ مُّقۡتَحِمࣱ مَّعَكُمۡ لَا مَرۡحَبَۢا بِهِمۡ إِنَّهُمۡ صَالُوا۟ ٱلنَّارِ ۝ قَالُوا۟ بَلۡ أَنتُمۡ لَا مَرۡحَبَۢا بِكُمۡ أَنتُمۡ قَدَّمۡتُمُوهُ لَنَا فَبِئۡسَ ٱلۡقَرَارُ ۝ رَبُّ ٱلسَّمَـٰوَ\u200A\u0670\u2060تِ وَٱلۡأَرۡضِ وَمَا بَیۡنَهُمَا ٱلۡعَزِیزُ ٱلۡغَفَّـٰرُ';

    const trimmed = smartTrimArabicAyahsWithMeta(surah38Sample, {
      startWords: 8,
      endWords: 6,
    });

    // Neither "أَزۡوَ" nor "\u0670\u2060تِ" should ever be sliced mid-word
    expect(trimmed.openingPhrase).toContain('أَزۡوَ\u200A\u0670\u2060جٌ');
    expect(trimmed.openingPhrase.endsWith('أَزۡوَ')).toBe(false);
    expect(trimmed.closingPhrase).toContain('ٱلسَّمَـٰوَ\u200A\u0670\u2060تِ');
    expect(trimmed.closingPhrase.startsWith('\u0670')).toBe(false);

    // Pre-corrupted input where U+200A was replaced by space re-attaches orphaned dagger-alif fragment
    expect(normalizeArabicWordWhitespace('رَبُّ ٱلسَّمَـٰوَ \u0670\u2060تِ وَٱلۡأَرۡضِ')).toBe(
      'رَبُّ ٱلسَّمَـٰوَ\u200A\u0670\u2060تِ وَٱلۡأَرۡضِ'
    );
  });

  it('(5) strictly rejects Q2 on online page 533 for p10_b3 Segment 2 (468-532) and accepts 532', () => {
    const segments = buildAllDivisionSegments();
    expect(segments.p10_b3.q2Ranges).toEqual([[468, 532]]);

    expect(() =>
      assertPaperFollowsThreeThirdsAndOrder('p10_b3', [420, 533, 560], segments)
    ).toThrow(/SEGMENT_MISMATCH_Q2/);

    expect(() =>
      assertPaperFollowsThreeThirdsAndOrder('p10_b3', [420, 532, 560], segments)
    ).not.toThrow();
  });

  it('(6) converts 15-line Indo-Pak online page numbers (1–610) to print copy page numbers (+1: 2–611)', () => {
    expect(toPrintPageNumber(1)).toBe('2');
    expect(toPrintPageNumber('4')).toBe('5');
    expect(toPrintPageNumber(532)).toBe('533');
    expect(toPrintPageNumber(610)).toBe('611');
    expect(toPrintPageNumber('')).toBe('');
  });
});
