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
        surahNo: 8,
        ayahRange: '75-81',
        pageNo: 161,
        startText: 'قَالَ الْمَلَأُ الَّذِينَ اسْتَكْبَرُوا مِنْ قَوْمِهِ',
        endText: 'بَلْ أَنْتُمْ قَوْمٌ مُسْرِفُونَ',
      },
      {
        number: 3,
        surahNo: 42,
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

describe('A5PrintBatch (pure B&W pre-cut A5 landscape blueprint)', () => {
  it('renders strictly 1 .tanjim-a5-sheet per paper with double frame, 4 corner SVGs, watermark, 2-column oral sections, no Bismillah, no Surah names, and no signature/date footer', () => {
    const papers = [makeSampleProps(1), makeSampleProps(2), makeSampleProps(3)];
    const html = renderToStaticMarkup(<A5PrintBatch papers={papers} />);

    // Strictly 1 sheet per paper
    expect(html.match(/class="tanjim-a5-sheet"/g) || []).toHaveLength(3);

    // Double frame & 4 corner SVGs per sheet (3 * 4 = 12)
    expect(html.match(/class="frame-outer"/g) || []).toHaveLength(3);
    expect(html.match(/class="frame-inner"/g) || []).toHaveLength(3);
    expect(html.match(/corner-ornament/g) || []).toHaveLength(12);

    // Watermark & header logo both use tanjim-logo.png (no local file:// path)
    expect(html.match(/class="watermark"/g) || []).toHaveLength(3);
    expect(html).toContain('tanjim-logo.png');
    expect(html).not.toContain('file:///home/bard');

    // NO dashed cut line, NO <hr>, NO Bismillah, NO Surah names, NO signature/date footer
    expect(html.toLowerCase()).not.toContain('dashed');
    expect(html).not.toContain('<hr');
    expect(html).not.toContain('بِسْمِ');
    expect(html).not.toContain('الرَّحْمٰنِ');
    expect(html).toContain('সূরা নং: ২');
    expect(html).not.toContain('আল-বাকারা');
    expect(html).not.toContain('স্বাক্ষর');
    expect(html).not.toContain('তারিখ');

    // All 3 dynamic sections, marks, updated exam edition/year & 2-column side-by-side layout
    expect(html).toContain('২৪তম কেন্দ্রীয় পরীক্ষা ১৪৪৮ হিজরী, ২০২৭ ঈসাব্দ-এর প্রশ্নপত্র');
    expect(html).toContain('পূর্ণমান:</strong> ২০০');
    expect(html).toContain('ক. পবিত্র কুরআন মাজীদ থেকে তিলাওয়াত');
    expect(html).toContain('মান: ১০০');
    expect(html).toContain('bottom-grid');
    expect(html).toContain('bottom-col-left');
    expect(html).toContain('bottom-col-right');
    expect(html).toContain('খ. তাজবীদ সংক্রান্ত প্রশ্ন');
    expect(html).toContain('গ. মাসায়েল');
    expect(html).not.toContain('দোয়া ও মাসআলা');
    expect(html).toContain('মান: ৫০');
    expect(html).toContain('গুন্নাহর হরফ কয়টি ও কী কী?');
    expect(html).toContain('অযুর ফরজ কয়টি ও কী কী?');
    expect(html).toContain('tanjim-gap');
    expect(html).toContain('-----');
  });

  it('enforces pure B&W ink, double hairline border, watermark, 2-column vertical rule, and A5 landscape @page in CSS', () => {
    const cssPath = path.resolve(process.cwd(), 'src/styles/questionPaperPrint.css');
    const css = fs.readFileSync(cssPath, 'utf8');

    // Zero colors / zero gray background fills
    expect(css).not.toContain('#163d6e');
    expect(css).not.toContain('#c81e2b');
    expect(css).not.toContain('#cbd5e1');
    expect(css).not.toContain('dashed');

    // Page & sheet dimensions
    expect(css).toContain('size: A5 landscape;');
    expect(css).toContain('margin: 0;');
    expect(css).toContain('width: 210mm;');
    expect(css).toContain('height: 147mm;');

    // Frame, header divider, watermark & 2-column vertical rule
    expect(css).toContain('border: 1.15pt solid #000000;');
    expect(css).toContain('border: 0.5pt solid #222222;');
    expect(css).toContain('border-bottom: 1pt solid #000000;');
    expect(css).toContain('width: 58mm;');
    expect(css).toContain('height: 58mm;');
    expect(css).toContain('opacity: 0.05;');
    expect(css).toContain('border-right: 0.5pt solid #444444;');

    // Unused padding-top removed from .bottom-grid
    const bottomGridMatch = css.match(/\.bottom-grid\s*\{[^}]*\}/);
    expect(bottomGridMatch).not.toBeNull();
    expect(bottomGridMatch![0]).not.toContain('padding-top');
  });
});
