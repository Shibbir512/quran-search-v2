import { EligibleRangeConfig, DEFAULT_ELIGIBLE_RANGE, ExamCounts } from './examPreFlightEngine';

export type DivisionKey = keyof ExamCounts;
export type PageRange = readonly [startPage: number, endPage: number];

export interface DivisionThirds {
  division: DivisionKey;
  q1Ranges: PageRange[];
  q2Ranges: PageRange[];
  q3Ranges: PageRange[];
}

function makeRangeArray(start: number, end: number): number[] {
  const out: number[] = [];
  for (let p = start; p <= end; p++) out.push(p);
  return out;
}

function compressToRanges(pages: number[]): PageRange[] {
  if (pages.length === 0) return [];
  const ranges: PageRange[] = [];
  let start = pages[0];
  let prev = pages[0];
  for (let i = 1; i < pages.length; i++) {
    if (pages[i] !== prev + 1) {
      ranges.push([start, prev]);
      start = pages[i];
    }
    prev = pages[i];
  }
  ranges.push([start, prev]);
  return ranges;
}

function splitPagesIntoThreeThirds(pages: number[]): [PageRange[], PageRange[], PageRange[]] {
  const n = pages.length;
  const base = Math.floor(n / 3);
  const rem = n % 3;
  const c1 = base + (rem >= 1 ? 1 : 0);
  const c2 = base + (rem >= 2 ? 1 : 0);
  return [
    compressToRanges(pages.slice(0, c1)),
    compressToRanges(pages.slice(c1, c1 + c2)),
    compressToRanges(pages.slice(c1 + c2)),
  ];
}

export function buildAllDivisionSegments(
  range: EligibleRangeConfig = DEFAULT_ELIGIBLE_RANGE
): Record<DivisionKey, DivisionThirds> {
  const [p1, p2, p3] = range.blockPages;
  const b1Start = range.startPage;
  const b1End = b1Start + p1 - 1;
  const b2Start = b1End + 1;
  const b2End = b2Start + p2 - 1;
  const b3Start = b2End + 1;
  const b3End = Math.min(range.endPageStrict, b3Start + p3 - 1);

  const b1 = makeRangeArray(b1Start, b1End);
  const b2 = makeRangeArray(b2Start, b2End);
  const b3 = makeRangeArray(b3Start, b3End);

  const pack = (division: DivisionKey, pages: number[]): DivisionThirds => {
    const [q1Ranges, q2Ranges, q3Ranges] = splitPagesIntoThreeThirds(pages);
    return { division, q1Ranges, q2Ranges, q3Ranges };
  };

  return {
    p10_b1: pack('p10_b1', b1),
    p10_b2: pack('p10_b2', b2),
    p10_b3: pack('p10_b3', b3),
    p20_12: pack('p20_12', [...b1, ...b2]),
    p20_23: pack('p20_23', [...b2, ...b3]),
    p20_13: pack('p20_13', [...b1, ...b3]),
    p30: {
      division: 'p30',
      q1Ranges: [[b1Start, b1End]],
      q2Ranges: [[b2Start, b2End]],
      q3Ranges: [[b3Start, b3End]],
    },
  };
}

export function isPageInRanges(page: number, ranges: PageRange[]): boolean {
  return ranges.some(([s, e]) => page >= s && page <= e);
}

/**
 * প্রতিটি তৈরি হওয়া প্রশ্নপত্রের ৩-ভাগ নীতি ও ধারাবাহিকতা (Q1 < Q2 < Q3) যাচাই করে।
 */
export function assertPaperFollowsThreeThirdsAndOrder(
  division: DivisionKey,
  pages: readonly [q1Page: number, q2Page: number, q3Page: number],
  segmentsMap: Record<DivisionKey, DivisionThirds> = buildAllDivisionSegments()
): void {
  const seg = segmentsMap[division];
  const [p1, p2, p3] = pages;

  if (!isPageInRanges(p1, seg.q1Ranges)) {
    throw new Error(`SEGMENT_MISMATCH_Q1: ${division}-এর ১ নং প্রশ্ন (পেইজ ${p1}) ১ম ভাগের বাইরে।`);
  }
  if (!isPageInRanges(p2, seg.q2Ranges)) {
    throw new Error(`SEGMENT_MISMATCH_Q2: ${division}-এর ২ নং প্রশ্ন (পেইজ ${p2}) ২য় ভাগের বাইরে।`);
  }
  if (!isPageInRanges(p3, seg.q3Ranges)) {
    throw new Error(`SEGMENT_MISMATCH_Q3: ${division}-এর ৩ নং প্রশ্ন (পেইজ ${p3}) ৩য় ভাগের বাইরে।`);
  }
  if (!(p1 < p2 && p2 < p3)) {
    throw new Error(`ORDER_VIOLATION: ধারাবাহিকতা ভঙ্গ হয়েছে (${p1}, ${p2}, ${p3})। অবশ্যই Q1 < Q2 < Q3 হতে হবে।`);
  }
  if (p2 - p1 < 2 || p3 - p2 < 2) {
    throw new Error(`ADJACENT_PAGE_VIOLATION: দুটি প্রশ্নের মধ্যে কমপক্ষে ২ পেইজের ব্যবধান থাকতে হবে (${p1}, ${p2}, ${p3})।`);
  }
}