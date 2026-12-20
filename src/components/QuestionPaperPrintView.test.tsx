import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { A5PrintBatch, type QuestionPaperProps } from './QuestionPaperPrintView';

function makeSampleProps(index: number): QuestionPaperProps {
  return {
    markaz: `দারুল উলুম কেন্দ্র ${index}`,
    marhala: '৩০ পারা',
    paraGroup: '১–৩০',
    questions: [
      {
        number: 1,
        surahNo: 2,
        ayahRange: '16-20',
        pageNo: 4,
        startText: 'إِنَّ الَّذِينَ كَفَرُوا سَوَاءٌ عَلَيْهِمْ',
        endText: 'وَأُولَٰئِكَ هُمُ الْمُفْلِحُونَ',
      },
      {
        number: 2,
        surahNo: 7,
        ayahRange: '75-81',
        pageNo: 161,
        startText: 'قَالَ الْمَلَأُ الَّذِينَ اسْتَكْبَرُوا مِنْ قَوْمِهِ',
        endText: 'بَلْ أَنْتُمْ قَوْمٌ مُسْرِفُونَ',
      },
      {
        number: 3,
        surahNo: 43,
        ayahRange: '41-50',
        pageNo: 493,
        startText: 'فَإِمَّا نَذْهَبَنَّ بِكَ فَإِنَّا',
        endText: 'الْعَذَابَ إِذَا هُمْ يَنْكُثُونَ',
      },
    ],
    tajweedQuestions: ['গুন্নাহর হরফ কয়টি ও কী কী?'],
    masalaQuestions: ['অযুর ফরজ কয়টি ও কী কী?'],
  };
}

describe('A5PrintBatch (pre-cut A5 landscape print template)', () => {
  it('renders strictly 1 .tanjim-a5-sheet per paper (3 papers -> 3 sheets) with no Bismillah, no Surah names, and no signature/date footer', () => {
    const papers = [makeSampleProps(1), makeSampleProps(2), makeSampleProps(3)];
    const html = renderToStaticMarkup(<A5PrintBatch papers={papers} />);

    // Strictly 1 sheet per paper (NO 2-up A4 stacking)
    const sheetMatches = html.match(/class="tanjim-a5-sheet"/g) || [];
    expect(sheetMatches).toHaveLength(3);

    // NO dashed cut line
    expect(html.toLowerCase()).not.toContain('dashed');
    expect(html.toLowerCase()).not.toContain('cut-line');

    // NO Bismillah
    expect(html).not.toContain('بِسْمِ');
    expect(html).not.toContain('الرَّحْمٰنِ');

    // Surah NUMBER only — NO Surah names
    expect(html).toContain('সূরা নং: ২');
    expect(html).not.toContain('আল-বাকারা');
    expect(html).not.toContain('আল-আরাফ');
    expect(html).not.toContain('আয-যুখরুফ');

    // NO signature / date footer
    expect(html).not.toContain('স্বাক্ষর');
    expect(html).not.toContain('তারিখ');

    // Includes all 3 exam sections & gap separator
    expect(html).toContain('তানযীমুল মাদারিসিল কাওমিয়া নরসিংদী');
    expect(html).toContain('ক. পবিত্র কুরআন মাজীদ থেকে তিলাওয়াত');
    expect(html).toContain('খ. তাজবীদ সংক্রান্ত প্রশ্ন');
    expect(html).toContain('গ. দোয়া ও মাসআলা');
    expect(html).toContain('tanjim-gap');
    expect(html).toContain('tanjim-logo.png');
    expect(html).not.toContain('<hr');
    expect(html).toContain('১ নং প্রশ্ন:');
    expect(html).toContain('পৃষ্ঠা নং: ৪');
  });

  it('keeps exact A5 landscape @page, colors, logo, and sheet dimensions in questionPaperPrint.css', () => {
    const cssPath = path.resolve(process.cwd(), 'src/styles/questionPaperPrint.css');
    const css = fs.readFileSync(cssPath, 'utf8');

    expect(css).toContain('size: A5 landscape;');
    expect(css).toContain('margin: 0;');
    expect(css).toContain('width: 210mm;');
    expect(css).toContain('height: 147mm;');
    expect(css).toContain('padding: 7.5mm 12mm 6mm;');
    expect(css).toContain('#163d6e');
    expect(css).toContain('#c81e2b');
    expect(css).toContain('width: 16.5mm;');
    expect(css).toContain('height: 16.5mm;');
    expect(css).toContain('padding-right: 3.5mm;');
    expect(css).toContain('display: table;');
    expect(css).toContain('margin: 0 auto;');
    expect(css).toContain('border-bottom: 1pt solid #000000;');
    expect(css).not.toContain('dashed');
  });
});
