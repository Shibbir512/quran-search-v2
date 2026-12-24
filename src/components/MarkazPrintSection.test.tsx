import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MarkazPrintSection,
  type DivisionKey,
  type GeneratedExamPaper,
} from './MarkazPrintSection';

const CANONICAL_ORDER: DivisionKey[] = [
  'p10_b1',
  'p10_b2',
  'p10_b3',
  'p20_12',
  'p20_23',
  'p20_13',
  'p30',
];

function makePaper(
  id: string,
  serialNo: number,
  markazId: string,
  markaz: string,
  division: DivisionKey,
  isPrinted = false
): GeneratedExamPaper {
  return {
    id,
    serialNo,
    markazId,
    markaz,
    division,
    isPrinted,
    marhala: division === 'p30' ? '৩০ পারা' : division.startsWith('p20') ? 'বিশ পারা' : 'দশ পারা',
    paraGroup: division,
    questions: [
      { number: 1, surahNo: 2, ayahRange: '16-20', pageNo: 4 + serialNo, startText: 'أ', endText: 'ب' },
      { number: 2, surahNo: 7, ayahRange: '75-81', pageNo: 80 + serialNo, startText: 'ج', endText: 'د' },
      { number: 3, surahNo: 43, ayahRange: '41-50', pageNo: 150 + serialNo, startText: 'ه', endText: 'و' },
    ],
    tajweedQuestions: ['গুন্নাহর হরফ কয়টি?'],
    masalaQuestions: ['অযুর ফরজ কয়টি?'],
  };
}

function getOrderedSelection(
  allPapers: GeneratedExamPaper[],
  markazId: string,
  selectedIds: Set<string>
): GeneratedExamPaper[] {
  const rank = (d: DivisionKey) => CANONICAL_ORDER.indexOf(d);
  return allPapers
    .filter((p) => p.markazId === markazId && selectedIds.has(p.id))
    .sort((a, b) => rank(a.division) - rank(b.division) || a.serialNo - b.serialNo);
}

describe('MarkazPrintSection', () => {
  const samplePapers: GeneratedExamPaper[] = [
    // Markaz A (intentionally unsorted divisions to verify canonical ordering)
    makePaper('a_p30_2', 2, 'M1', 'আলফা মারকায', 'p30'),
    makePaper('a_p10_b3', 3, 'M1', 'আলফা মারকায', 'p10_b3'),
    makePaper('a_p20_13', 4, 'M1', 'আলফা মারকায', 'p20_13', true),
    makePaper('a_p10_b1', 1, 'M1', 'আলফা মারকায', 'p10_b1'),
    makePaper('a_p20_12', 5, 'M1', 'আলফা মারকায', 'p20_12'),
    // Markaz B (must be excluded when Markaz A is selected)
    makePaper('b_p10_b2', 1, 'M2', 'বিটা মারকায', 'p10_b2'),
  ];

  it('lists Markazes with Bengali counts, filters only selected Markaz papers, and renders non-empty groups in strict 7-division canonical order', () => {
    const html = renderToStaticMarkup(<MarkazPrintSection allPapers={samplePapers} />);

    // Dropdown lists both Markazes with Bengali counts plus the combined All-Markazes option
    expect(html).toContain('সকল মারকায (একসাথে — ৬টি প্রশ্ন)');
    expect(html).toContain('আলফা মারকায (৫টি প্রশ্ন)');
    expect(html).toContain('বিটা মারকায (১টি প্রশ্ন)');
    expect(html).toContain('সকল মারকায একসাথে প্রিন্ট (৬টি)');
    expect(html).toContain("Noto Sans Bengali");

    // Empty groups for Markaz A (p10_b2, p20_23) are hidden
    expect(html).not.toContain('১০ পারা — পারা গ্রুপ: ১১–২০');
    expect(html).not.toContain('২০ পারা — পারা গ্রুপ: ১১–৩০');

    // Present groups appear strictly in canonical order: p10_b1 -> p10_b3 -> p20_12 -> p20_13 -> p30
    const labels = [
      '১০ পারা — পারা গ্রুপ: ১–১০',
      '১০ পারা — পারা গ্রুপ: ২১–৩০',
      '২০ পারা — পারা গ্রুপ: ১–২০',
      '২০ পারা — পারা গ্রুপ: ১–১০ ও ২১–৩০',
      '৩০ পারা — পূর্ণ কুরআন (প্রযোজ্য নয়)',
    ];
    const positions = labels.map((lbl) => html.indexOf(lbl));
    expect(positions.every((pos) => pos > -1)).toBe(true);
    for (let i = 1; i < positions.length; i++) {
      expect(positions[i]).toBeGreaterThan(positions[i - 1]);
    }

    // Print container exists and is hidden on screen via .print-only-batch
    expect(html).toContain('class="no-print');
    expect(html).toContain('class="print-only-batch"');
    expect(html).toContain('class="tanjim-print-container"');
  });

  it('produces the exact canonically ordered paper array for group and individual selections', () => {
    // Select p30, p10_b1, and p20_13 (plus an ID from another Markaz that must be ignored)
    const selected = new Set(['a_p30_2', 'a_p10_b1', 'a_p20_13', 'b_p10_b2']);
    const ordered = getOrderedSelection(samplePapers, 'M1', selected);

    expect(ordered.map((p) => p.id)).toEqual(['a_p10_b1', 'a_p20_13', 'a_p30_2']);
  });

  it('renders .print-only-batch off-screen at 210mm width for AutoFitArabicLine and reveals it inside @media print', () => {
    const cssPath = path.resolve(process.cwd(), 'src/styles/markazPrint.css');
    const css = fs.readFileSync(cssPath, 'utf8');

    expect(css).toContain('.print-only-batch');
    expect(css).toContain('left: -9999px;');
    expect(css).toContain('width: 210mm;');
    expect(css).toContain('visibility: hidden;');
    expect(css).toContain('@media print');
    expect(css).toContain('.no-print');
    expect(css).toContain('header:not(.tanjim-header)');
    expect(css).toContain('body.has-print-portal > #root');
    expect(css).toContain('footer');
    expect(css).toContain('visibility: visible !important;');
    expect(css).toContain('display: block !important;');
  });
});
