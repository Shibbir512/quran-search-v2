import type { AyahLineSegment, MushafDataset, MushafLine, MushafPage } from './mushafTypes';
import type { SurahAyahText } from './quranApiService';
import { normalizeArabicWordWhitespace } from './arabicTrim';
import { toEnglishDigits } from './surahData';

export interface AyahRef {
  surah: number;
  ayah: number;
}

export interface AyahSelectionRange {
  start: AyahRef;
  end: AyahRef;
}

export interface SelectedAyahMeta {
  surah: number;
  ayah: number;
  pageNumber: number;
  printPage: number;
  startLine: number;
  endLine: number;
  isPartialFromPrev: boolean;
  continuesToNext: boolean;
}

export interface SelectionMetrics {
  ayahs: SelectedAyahMeta[];
  ayahCount: number;
  totalLines: number;
  pagesCovered: number[];
  startPrintPage: number;
  endPrintPage: number;
  surahStr: string;
  ayatStr: string;
  pageStr: string;
  fullText: string;
  missingSurahs: number[];
}

export interface AyahWordRef {
  surah: number;
  ayah: number;
  /** 0-based word index within the ayah's normalized Arabic text */
  wordIndex: number;
}

export interface WordSelectionRange {
  start: AyahWordRef;
  end: AyahWordRef;
}

export interface WordSelectionMetrics extends SelectionMetrics {
  wordCount: number;
  isPartialStart: boolean;
  isPartialEnd: boolean;
}

export interface DistributedSegment {
  key: string;
  surah: number;
  ayah: number;
  lineNumber: number;
  text: string;
  /** 0-based index of the first word of this line segment within the full ayah */
  wordStartIndex: number;
  isAyahStart: boolean;
  isAyahEnd: boolean;
  isFirstOnPage: boolean;
  isLastOnPage: boolean;
  isLoaded: boolean;
}

export interface DistributedMushafLine {
  lineNumber: number;
  lineType: MushafLine['line_type'];
  region?: MushafLine['region'];
  surahHeaderNumber?: number;
  segments: DistributedSegment[];
}

export interface ParsedQuestionRef {
  surah?: number;
  fromAyah?: number;
  toAyah?: number;
  printPage?: number;
}

export function ayahRefKey(ref: AyahRef): string {
  return `${ref.surah}:${ref.ayah}`;
}

export function compareAyahRefs(a: AyahRef, b: AyahRef): number {
  if (a.surah !== b.surah) return a.surah - b.surah;
  return a.ayah - b.ayah;
}

export function normalizeSelectionRange(a: AyahRef, b: AyahRef): AyahSelectionRange {
  return compareAyahRefs(a, b) <= 0 ? { start: a, end: b } : { start: b, end: a };
}

export function isAyahInRange(ref: AyahRef, range: AyahSelectionRange | null): boolean {
  if (!range) return false;
  return compareAyahRefs(ref, range.start) >= 0 && compareAyahRefs(ref, range.end) <= 0;
}

export function isSameAyah(a: AyahRef | null, b: AyahRef | null): boolean {
  if (!a || !b) return false;
  return a.surah === b.surah && a.ayah === b.ayah;
}

export function wordRefKey(ref: AyahWordRef): string {
  return `${ref.surah}:${ref.ayah}:${ref.wordIndex}`;
}

export function compareWordRefs(a: AyahWordRef, b: AyahWordRef): number {
  const ayahCmp = compareAyahRefs(a, b);
  if (ayahCmp !== 0) return ayahCmp;
  return a.wordIndex - b.wordIndex;
}

export function normalizeWordRange(a: AyahWordRef, b: AyahWordRef): WordSelectionRange {
  return compareWordRefs(a, b) <= 0 ? { start: a, end: b } : { start: b, end: a };
}

export function isSameWordRef(a: AyahWordRef | null, b: AyahWordRef | null): boolean {
  if (!a || !b) return false;
  return a.surah === b.surah && a.ayah === b.ayah && a.wordIndex === b.wordIndex;
}

export function isWordInRange(ref: AyahWordRef, range: WordSelectionRange | null): boolean {
  if (!range) return false;
  return compareWordRefs(ref, range.start) >= 0 && compareWordRefs(ref, range.end) <= 0;
}

/**
 * Splits normalized Indo-Pak Arabic ayah text into words without breaking
 * dagger-alif hair-spaces (\u200A) or word joiners (\u2060).
 */
export function splitAyahWords(rawArabic: string): string[] {
  const cleaned = normalizeArabicWordWhitespace(rawArabic);
  return cleaned ? cleaned.split(' ') : [];
}

/**
 * Finds the starting print page (falling back to online page_number) of a given Surah
 * inside the active 15-line Mushaf dataset.
 */
export function findSurahStartPrintPage(
  dataset: MushafDataset,
  surahNumber: number
): number | null {
  let firstAnyPage: number | null = null;
  for (const page of dataset.pages) {
    for (const line of page.lines) {
      if (line.line_type !== 'text') continue;
      for (const seg of line.segments) {
        if (seg.surah_number === surahNumber) {
          const pp = page.print_page ?? page.page_number;
          if (seg.ayah_number === 1) return pp;
          if (firstAnyPage === null) firstAnyPage = pp;
        }
      }
    }
  }
  return firstAnyPage;
}

export function parseQuestionRef(
  surahStr?: string,
  ayatStr?: string,
  pageStr?: string
): ParsedQuestionRef {
  const cleanSurah = toEnglishDigits(surahStr || '').trim();
  const cleanAyat = toEnglishDigits(ayatStr || '').trim();
  const cleanPage = toEnglishDigits(pageStr || '').trim();

  const surahMatch = cleanSurah.match(/^(\d+)/);
  const surah = surahMatch ? parseInt(surahMatch[1], 10) : undefined;

  const pageMatch = cleanPage.match(/^(\d+)/);
  const printPage = pageMatch ? parseInt(pageMatch[1], 10) : undefined;

  let fromAyah: number | undefined;
  let toAyah: number | undefined;

  if (cleanAyat) {
    const nums = cleanAyat.match(/\d+/g)?.map((n) => parseInt(n, 10)).filter((n) => Number.isFinite(n));
    if (nums && nums.length > 0) {
      fromAyah = nums[0];
      toAyah = nums.length > 1 ? nums[nums.length - 1] : nums[0];
      if (toAyah < fromAyah) {
        const tmp = fromAyah;
        fromAyah = toAyah;
        toAyah = tmp;
      }
    }
  }

  return {
    surah: surah && Number.isFinite(surah) && surah >= 1 && surah <= 114 ? surah : undefined,
    fromAyah: fromAyah && Number.isFinite(fromAyah) ? fromAyah : undefined,
    toAyah: toAyah && Number.isFinite(toAyah) ? toAyah : undefined,
    printPage: printPage && Number.isFinite(printPage) && printPage > 0 ? printPage : undefined,
  };
}

/**
 * Formats an ordered list of selected ayahs into concise Surah & Ayat strings.
 */
export function formatSurahAyatStrings(ayahs: AyahRef[]): { surahStr: string; ayatStr: string } {
  const surahMap = new Map<number, number[]>();
  ayahs.forEach((v) => {
    if (!surahMap.has(v.surah)) surahMap.set(v.surah, []);
    const list = surahMap.get(v.surah)!;
    if (!list.includes(v.ayah)) list.push(v.ayah);
  });

  const surahParts: string[] = [];
  const ayatParts: string[] = [];

  surahMap.forEach((list, surahNum) => {
    surahParts.push(String(surahNum));
    const sorted = [...list].sort((a, b) => a - b);
    let rangeStart = sorted[0];
    let prev = sorted[0];
    const ranges: string[] = [];

    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] !== prev + 1) {
        ranges.push(rangeStart === prev ? `${rangeStart}` : `${rangeStart}-${prev}`);
        rangeStart = sorted[i];
      }
      prev = sorted[i];
    }
    ranges.push(rangeStart === prev ? `${rangeStart}` : `${rangeStart}-${prev}`);
    ayatParts.push(ranges.join(', '));
  });

  return {
    surahStr: surahParts.join(', '),
    ayatStr: ayatParts.join(', '),
  };
}

/**
 * Resolves exact Mushaf line metrics, covered print pages, formatted references,
 * and combined Indo-Pak Arabic text for a start..end ayah selection range.
 */
export function computeSelectionMetrics(
  dataset: MushafDataset,
  range: AyahSelectionRange,
  surahTexts: Record<number, SurahAyahText[]>,
  getCachedFn?: (surahNum: number) => SurahAyahText[] | null
): SelectionMetrics {
  const normalized = normalizeSelectionRange(range.start, range.end);
  const ayahMap = new Map<string, SelectedAyahMeta>();
  const orderedKeys: string[] = [];
  const touchedLines = new Set<string>();
  const pagesSet = new Set<number>();

  // Traverse pages in order so cross-page selections are exact
  for (const page of dataset.pages) {
    const printPage = page.print_page ?? page.page_number;

    for (const line of page.lines) {
      if (line.line_type !== 'text') continue;

      let lineTouched = false;
      for (const seg of line.segments) {
        const ref: AyahRef = { surah: seg.surah_number, ayah: seg.ayah_number };
        if (!isAyahInRange(ref, normalized)) continue;

        lineTouched = true;
        pagesSet.add(printPage);
        const key = ayahRefKey(ref);
        const existing = ayahMap.get(key);

        if (!existing) {
          ayahMap.set(key, {
            surah: seg.surah_number,
            ayah: seg.ayah_number,
            pageNumber: page.page_number,
            printPage,
            startLine: line.line_number,
            endLine: line.line_number,
            isPartialFromPrev: seg.is_ayah_start === false,
            continuesToNext: seg.is_ayah_end === false,
          });
          orderedKeys.push(key);
        } else {
          if (page.page_number === existing.pageNumber) {
            existing.endLine = Math.max(existing.endLine, line.line_number);
          }
          if (seg.is_ayah_end === true) existing.continuesToNext = false;
          if (seg.is_ayah_end === false) existing.continuesToNext = true;
        }
      }

      if (lineTouched) {
        touchedLines.add(`${page.page_number}:${line.line_number}`);
      }
    }
  }

  const ayahs = orderedKeys.map((k) => ayahMap.get(k)!);
  const pagesCovered = Array.from(pagesSet).sort((a, b) => a - b);

  // If the dataset didn't contain one of the ayahs (e.g., sample subset fallback),
  // synthesize the single-surah contiguous sequence so preview still works cleanly.
  const refList: AyahRef[] =
    ayahs.length > 0
      ? ayahs.map((a) => ({ surah: a.surah, ayah: a.ayah }))
      : normalized.start.surah === normalized.end.surah
        ? Array.from(
            { length: normalized.end.ayah - normalized.start.ayah + 1 },
            (_, idx) => ({
              surah: normalized.start.surah,
              ayah: normalized.start.ayah + idx,
            })
          )
        : [normalized.start, normalized.end];

  const missingSet = new Set<number>();
  const arabicParts: string[] = [];

  for (const ref of refList) {
    const list = surahTexts[ref.surah] ?? getCachedFn?.(ref.surah) ?? null;
    if (!list) {
      missingSet.add(ref.surah);
      continue;
    }
    const found = list.find((a) => a.ayah === ref.ayah);
    if (found?.arabic) {
      arabicParts.push(found.arabic);
    }
  }

  const { surahStr, ayatStr } = formatSurahAyatStrings(refList);
  const startPrintPage = pagesCovered[0] ?? 0;
  const endPrintPage = pagesCovered[pagesCovered.length - 1] ?? startPrintPage;

  return {
    ayahs,
    ayahCount: refList.length,
    totalLines: touchedLines.size,
    pagesCovered,
    startPrintPage,
    endPrintPage,
    surahStr,
    ayatStr,
    pageStr: startPrintPage > 0 ? String(startPrintPage) : '',
    fullText: arabicParts.join(' ۝ '),
    missingSurahs: Array.from(missingSet),
  };
}

/**
 * Computes exact metrics and partial-ayah Arabic text for a word-level selection range
 * (single partial ayah OR spanning across multiple ayahs/pages).
 */
export function computeWordSelectionMetrics(
  dataset: MushafDataset,
  wordRange: WordSelectionRange,
  surahTexts: Record<number, SurahAyahText[]>,
  getCachedFn?: (surahNum: number) => SurahAyahText[] | null
): WordSelectionMetrics {
  const ayahRange: AyahSelectionRange = {
    start: { surah: wordRange.start.surah, ayah: wordRange.start.ayah },
    end: { surah: wordRange.end.surah, ayah: wordRange.end.ayah },
  };
  const base = computeSelectionMetrics(dataset, ayahRange, surahTexts, getCachedFn);

  const refList: AyahRef[] =
    base.ayahs.length > 0
      ? base.ayahs.map((a) => ({ surah: a.surah, ayah: a.ayah }))
      : wordRange.start.surah === wordRange.end.surah
        ? Array.from(
            { length: Math.max(0, wordRange.end.ayah - wordRange.start.ayah + 1) },
            (_, i) => ({ surah: wordRange.start.surah, ayah: wordRange.start.ayah + i })
          )
        : [ayahRange.start, ayahRange.end];

  const parts: string[] = [];
  let wordCount = 0;
  let isPartialStart = false;
  let isPartialEnd = false;

  refList.forEach((ref, idx) => {
    const list = surahTexts[ref.surah] ?? getCachedFn?.(ref.surah) ?? null;
    if (!list) return;
    const found = list.find((a) => a.ayah === ref.ayah);
    if (!found?.arabic) return;
    const words = splitAyahWords(found.arabic);
    if (words.length === 0) return;

    const isFirst = idx === 0;
    const isLast = idx === refList.length - 1;
    const fromIdx = isFirst ? Math.max(0, Math.min(words.length - 1, wordRange.start.wordIndex)) : 0;
    const toIdx = isLast ? Math.max(fromIdx, Math.min(words.length - 1, wordRange.end.wordIndex)) : words.length - 1;

    if (isFirst && fromIdx > 0) isPartialStart = true;
    if (isLast && toIdx < words.length - 1) isPartialEnd = true;

    const slice = words.slice(fromIdx, toIdx + 1);
    wordCount += slice.length;
    if (slice.length > 0) {
      parts.push(slice.join(' '));
    }
  });

  return {
    ...base,
    fullText: parts.join(' ۝ '),
    wordCount,
    isPartialStart,
    isPartialEnd,
  };
}

/**
 * Computes approximate proportional word weights for a segment based on how many
 * ayah segments share the same physical line.
 */
function segmentLineWeight(segCountOnLine: number): number {
  if (segCountOnLine <= 1) return 1;
  return Math.max(0.32, 1 / segCountOnLine);
}

/**
 * Collects every segment occurrence of a given (surah, ayah) across neighboring pages
 * (prev, current, next) so cross-page continuation ayahs show the right word slice.
 */
function collectNeighborOccurrences(
  pages: MushafPage[],
  pageIndex: number,
  surah: number,
  ayah: number
): Array<{ pageNumber: number; lineNumber: number; weight: number; isStart: boolean; isEnd: boolean }> {
  const result: Array<{
    pageNumber: number;
    lineNumber: number;
    weight: number;
    isStart: boolean;
    isEnd: boolean;
  }> = [];

  // Walk backward if the ayah continues from earlier pages
  let startIdx = pageIndex;
  while (startIdx > 0) {
    const prevPage = pages[startIdx - 1];
    const hasAyah = prevPage.lines.some(
      (l) =>
        l.line_type === 'text' &&
        l.segments.some((s) => s.surah_number === surah && s.ayah_number === ayah)
    );
    if (!hasAyah) break;
    startIdx--;
  }

  // Walk forward if the ayah continues to subsequent pages
  let endIdx = pageIndex;
  while (endIdx < pages.length - 1) {
    const nextPage = pages[endIdx + 1];
    const hasAyah = nextPage.lines.some(
      (l) =>
        l.line_type === 'text' &&
        l.segments.some((s) => s.surah_number === surah && s.ayah_number === ayah)
    );
    if (!hasAyah) break;
    endIdx++;
  }

  for (let pIdx = startIdx; pIdx <= endIdx; pIdx++) {
    const p = pages[pIdx];
    for (const line of p.lines) {
      if (line.line_type !== 'text') continue;
      const matching = line.segments.filter(
        (s) => s.surah_number === surah && s.ayah_number === ayah
      );
      if (matching.length === 0) continue;
      const weight = segmentLineWeight(line.segments.length);
      for (const m of matching) {
        result.push({
          pageNumber: p.page_number,
          lineNumber: line.line_number,
          weight,
          isStart: m.is_ayah_start !== false,
          isEnd: m.is_ayah_end !== false,
        });
      }
    }
  }

  return result;
}

/**
 * Splits an ayah's words proportionally across its exact 15-line physical segments.
 * Preserves all Indo-Pak diacritics, dagger alif hair-spaces (U+200A), and word joiners.
 */
function allocateWordsForPage(
  words: string[],
  occurrences: Array<{ pageNumber: number; lineNumber: number; weight: number }>,
  currentPageNumber: number
): Map<number, { text: string; startIndex: number }> {
  const lineTextMap = new Map<number, { text: string; startIndex: number }>();
  const totalWords = words.length;
  const occCount = occurrences.length;
  if (totalWords === 0 || occCount === 0) return lineTextMap;

  const totalWeight = occurrences.reduce((acc, o) => acc + o.weight, 0) || occCount;
  let cursor = 0;

  for (let i = 0; i < occCount; i++) {
    const occ = occurrences[i];
    const remainingOccs = occCount - i;
    const isLast = i === occCount - 1;

    let count: number;
    if (isLast) {
      count = Math.max(0, totalWords - cursor);
    } else {
      const remainingWeight = occurrences
        .slice(i)
        .reduce((acc, o) => acc + o.weight, 0);
      const rawShare = Math.round(((totalWords - cursor) * occ.weight) / (remainingWeight || totalWeight));
      // Keep at least 1 word per segment when enough words remain
      const maxAllowed = Math.max(0, totalWords - cursor - (remainingOccs - 1));
      const minAllowed = totalWords - cursor >= remainingOccs ? 1 : 0;
      count = Math.min(maxAllowed, Math.max(minAllowed, rawShare));
    }

    const sliceStart = cursor;
    const slice = words.slice(cursor, cursor + count);
    cursor += count;

    if (occ.pageNumber === currentPageNumber && slice.length > 0) {
      const prev = lineTextMap.get(occ.lineNumber);
      const joined = slice.join(' ');
      lineTextMap.set(occ.lineNumber, {
        text: prev ? `${prev.text} ${joined}` : joined,
        startIndex: prev ? prev.startIndex : sliceStart,
      });
    }
  }

  return lineTextMap;
}

/**
 * Builds the authentic 15-line visual representation of a Mushaf page,
 * distributing actual Indo-Pak Arabic words across every line segment while
 * preserving surah_header and bismillah rows cleanly.
 */
export function buildDistributedPageLines(
  dataset: MushafDataset,
  page: MushafPage,
  surahTexts: Record<number, SurahAyahText[]>,
  getCachedFn?: (surahNum: number) => SurahAyahText[] | null
): DistributedMushafLine[] {
  const pageIndex = dataset.pages.findIndex((p) => p.page_number === page.page_number);

  // Pre-compute word allocations for every unique ayah appearing on this page
  const pageAyahKeys = new Set<string>();
  const pageFirstOccLine = new Map<string, number>();
  const pageLastOccLine = new Map<string, number>();

  for (const line of page.lines) {
    if (line.line_type !== 'text') continue;
    for (const seg of line.segments) {
      const key = `${seg.surah_number}:${seg.ayah_number}`;
      pageAyahKeys.add(key);
      if (!pageFirstOccLine.has(key)) pageFirstOccLine.set(key, line.line_number);
      pageLastOccLine.set(key, line.line_number);
    }
  }

  const allocatedByAyah = new Map<
    string,
    { map: Map<number, { text: string; startIndex: number }>; loaded: boolean }
  >();

  pageAyahKeys.forEach((key) => {
    const [sStr, aStr] = key.split(':');
    const surah = Number(sStr);
    const ayah = Number(aStr);
    const surahList = surahTexts[surah] ?? getCachedFn?.(surah) ?? null;
    const rawArabic = surahList?.find((v) => v.ayah === ayah)?.arabic ?? '';
    const words = splitAyahWords(rawArabic);

    const occurrences =
      pageIndex >= 0
        ? collectNeighborOccurrences(dataset.pages, pageIndex, surah, ayah)
        : page.lines
            .filter((l) => l.line_type === 'text')
            .flatMap((l) =>
              l.segments
                .filter((s) => s.surah_number === surah && s.ayah_number === ayah)
                .map(() => ({
                  pageNumber: page.page_number,
                  lineNumber: l.line_number,
                  weight: segmentLineWeight(l.segments.length),
                }))
            );

    allocatedByAyah.set(key, {
      map: allocateWordsForPage(words, occurrences, page.page_number),
      loaded: Boolean(surahList),
    });
  });

  // Resolve next surah number for surah_header rows so header bands display exact Surah names
  const findUpcomingSurah = (fromLineIdx: number): number | undefined => {
    for (let i = fromLineIdx; i < page.lines.length; i++) {
      const firstSeg = page.lines[i].segments[0];
      if (firstSeg?.surah_number) return firstSeg.surah_number;
    }
    return undefined;
  };

  // Deduplicate consecutive surah_header rows into clean visual metadata
  return page.lines.map((line, lineIdx) => {
    if (line.line_type === 'surah_header') {
      return {
        lineNumber: line.line_number,
        lineType: 'surah_header',
        region: line.region,
        surahHeaderNumber: findUpcomingSurah(lineIdx),
        segments: [],
      };
    }

    if (line.line_type === 'bismillah') {
      return {
        lineNumber: line.line_number,
        lineType: 'bismillah',
        region: line.region,
        surahHeaderNumber: findUpcomingSurah(lineIdx),
        segments: [],
      };
    }

    const segments: DistributedSegment[] = line.segments.map((seg: AyahLineSegment) => {
      const key = `${seg.surah_number}:${seg.ayah_number}`;
      const alloc = allocatedByAyah.get(key);
      const entry = alloc?.map.get(line.line_number);
      return {
        key: `${key}@${line.line_number}`,
        surah: seg.surah_number,
        ayah: seg.ayah_number,
        lineNumber: line.line_number,
        text: entry?.text ?? '',
        wordStartIndex: entry?.startIndex ?? 0,
        isAyahStart: seg.is_ayah_start !== false,
        isAyahEnd: seg.is_ayah_end !== false,
        isFirstOnPage: pageFirstOccLine.get(key) === line.line_number,
        isLastOnPage: pageLastOccLine.get(key) === line.line_number,
        isLoaded: Boolean(alloc?.loaded),
      };
    });

    return {
      lineNumber: line.line_number,
      lineType: 'text',
      region: line.region,
      segments,
    };
  });
}

/**
 * Formats an ayah reference range concisely in Bengali labels.
 */
export function formatRangeLabelBn(
  range: AyahSelectionRange,
  getSurahNameBn: (num: number) => string,
  toBn: (val: string | number) => string
): string {
  const startName = getSurahNameBn(range.start.surah);
  if (range.start.surah === range.end.surah) {
    if (range.start.ayah === range.end.ayah) {
      return `${startName} (${toBn(range.start.ayah)})`;
    }
    return `${startName} (${toBn(range.start.ayah)}–${toBn(range.end.ayah)})`;
  }
  const endName = getSurahNameBn(range.end.surah);
  return `${startName} ${toBn(range.start.ayah)} – ${endName} ${toBn(range.end.ayah)}`;
}
