import sampleMushafRaw from '../data/mushaf_15line_sample.json';
import sampleMutashabihatRaw from '../data/mutashabihat_sample.json';
import verifiedPagesRaw from '../data/mushaf_pages_15line.json';
import type {
  AyahRangeLineMetrics,
  DecadeId,
  MushafDataset,
  MushafLineType,
  MushafPage,
  MutashabihatDataset,
  MutashabihatEntry,
  MutashabihatType,
  PageRegion,
  VerifiedMushafPageRecord,
  VerifiedMushafPagesFile,
} from './mushafTypes';

const MUSHAF_STORAGE_KEY = 'tanzim_mushaf_dataset_v1';
const MUTASHABIHAT_STORAGE_KEY = 'tanzim_mutashabihat_dataset_v1';

const VALID_LINE_TYPES = new Set<MushafLineType>(['surah_header', 'bismillah', 'text']);
const VALID_MUTASHABIHAT_TYPES = new Set<MutashabihatType>([
  'same_surah',
  'different_surah',
  'alfaz_mutashabihat',
]);

/**
 * Returns the verified 610-page 15-Line Indo-Pak Mushaf index from
 * data/mushaf_pages_15line_verified.json (online 1-610, print 2-611).
 */
export function getVerifiedMushafPagesFile(): VerifiedMushafPagesFile {
  return verifiedPagesRaw as VerifiedMushafPagesFile;
}

const verifiedPageByOnlineMap: Map<number, VerifiedMushafPageRecord> = new Map(
  (verifiedPagesRaw as VerifiedMushafPagesFile).pages.map((p) => [p.online_page, p])
);

/**
 * Returns verified page records, optionally filtered strictly to verification_status === 'verified'.
 */
export function getVerifiedMushafPages(onlyVerified = true): VerifiedMushafPageRecord[] {
  const all = (verifiedPagesRaw as VerifiedMushafPagesFile).pages;
  return onlyVerified ? all.filter((p) => p.verification_status === 'verified') : all;
}

/**
 * Looks up a page record from data/mushaf_pages_15line_verified.json by online_page (1..610).
 * Never guesses page numbers.
 */
export function getVerifiedPageRecord(onlinePage: number): VerifiedMushafPageRecord | undefined {
  return verifiedPageByOnlineMap.get(onlinePage);
}

function compareSurahAyah(s1: number, a1: number, s2: number, a2: number): number {
  if (s1 !== s2) return s1 - s2;
  return a1 - a2;
}

/**
 * Finds the exact verified online & print page containing a given (surah, ayah)
 * using data/mushaf_pages_15line_verified.json. Returns null if not found.
 */
export function findVerifiedPageForVerse(
  surah: number,
  ayah: number,
  onlyVerified = true
): VerifiedMushafPageRecord | null {
  const pages = getVerifiedMushafPages(onlyVerified);
  for (const p of pages) {
    if (
      compareSurahAyah(surah, ayah, p.start_surah, p.start_ayah) >= 0 &&
      compareSurahAyah(surah, ayah, p.end_surah, p.end_ayah) <= 0
    ) {
      return p;
    }
  }
  return null;
}

/**
 * Returns the physical Mushaf page region for a 15-line page:
 * lines 1-5 -> 'start', 6-10 -> 'middle', 11-15 -> 'end'
 */
export function getPageRegion(lineNumber: number): PageRegion {
  if (lineNumber >= 1 && lineNumber <= 5) return 'start';
  if (lineNumber >= 6 && lineNumber <= 10) return 'middle';
  return 'end';
}

/**
 * Maps a Juz (Para) number 1..30 to its Decade ID.
 */
export function getDecadeForJuz(juzNumber: number): DecadeId {
  if (juzNumber <= 10) return '1-10';
  if (juzNumber <= 20) return '11-20';
  return '21-30';
}

export interface HafeziParaPageRange {
  para: number;
  startOnline: number;
  endOnline: number;
  startPrint: number;
  endPrint: number;
}

export interface HafeziParaPageInfo {
  para: number;
  pageInPara: number;
  totalPagesInPara: number;
  printPage: number;
  onlinePage: number;
}

/**
 * Single source of truth for the 610-page 15-line Indo-Pak Hafezi Mushaf Para/page mapping
 * (online 1–610, print 2–611), matching `juz_number` in `data/mushaf_15line_full.json`:
 * - Para 1: online 1–21 (print 2–22, 21 pages)
 * - Para 2–28: strictly 20 pages each
 * - Para 29: online 562–585 (print 563–586, 24 pages)
 * - Para 30: online 586–610 (print 587–611, 25 pages)
 */
export const HAFEZI_PARA_PAGE_RANGES: ReadonlyArray<HafeziParaPageRange> = Array.from(
  { length: 30 },
  (_, idx) => {
    const para = idx + 1;
    let startOnline: number;
    let endOnline: number;
    if (para === 1) {
      startOnline = 1;
      endOnline = 21;
    } else if (para <= 28) {
      startOnline = 22 + (para - 2) * 20;
      endOnline = startOnline + 19;
    } else if (para === 29) {
      startOnline = 562;
      endOnline = 585;
    } else {
      startOnline = 586;
      endOnline = 610;
    }
    return {
      para,
      startOnline,
      endOnline,
      startPrint: startOnline + 1,
      endPrint: endOnline + 1,
    };
  }
);

/**
 * Reverse-lookup from Hafezi Mushaf `onlinePage` (1..610) to Para & page-within-Para.
 */
export function getHafeziParaPageFromOnline(onlinePage: number): HafeziParaPageInfo | null {
  if (!Number.isInteger(onlinePage) || onlinePage < 1 || onlinePage > 610) return null;
  for (const r of HAFEZI_PARA_PAGE_RANGES) {
    if (onlinePage >= r.startOnline && onlinePage <= r.endOnline) {
      return {
        para: r.para,
        pageInPara: onlinePage - r.startOnline + 1,
        totalPagesInPara: r.endOnline - r.startOnline + 1,
        printPage: onlinePage + 1,
        onlinePage,
      };
    }
  }
  return null;
}

/**
 * Reverse-lookup from Hafezi Mushaf `printPage` (2..611) to Para & page-within-Para.
 */
export function getHafeziParaPage(printPage: number): HafeziParaPageInfo | null {
  if (!Number.isInteger(printPage) || printPage < 2 || printPage > 611) return null;
  return getHafeziParaPageFromOnline(printPage - 1);
}

/**
 * Forward-lookup from `(para, pageInPara)` to Hafezi Mushaf `printPage` (2..611).
 */
export function getHafeziPrintPageFromPara(para: number, pageInPara: number): number | null {
  if (!Number.isInteger(para) || para < 1 || para > 30) return null;
  if (!Number.isInteger(pageInPara) || pageInPara < 1) return null;
  const r = HAFEZI_PARA_PAGE_RANGES[para - 1];
  const total = r.endPrint - r.startPrint + 1;
  if (pageInPara > total) return null;
  return r.startPrint + pageInPara - 1;
}

/**
 * Returns total pages in a given Hafezi Para (1..30), or 0 for invalid Para numbers.
 */
export function getHafeziTotalPagesInPara(para: number): number {
  if (!Number.isInteger(para) || para < 1 || para > 30) return 0;
  const r = HAFEZI_PARA_PAGE_RANGES[para - 1];
  return r.endPrint - r.startPrint + 1;
}

/**
 * Clamps a candidate `pageInPara` into `[1, totalPagesInPara]` for a valid Para (1..30).
 * Returns `null` if the Para is invalid or `pageInPara` is null.
 */
export function clampPageInPara(para: number, pageInPara: number | null): number | null {
  const total = getHafeziTotalPagesInPara(para);
  if (total <= 0 || pageInPara === null || !Number.isFinite(pageInPara)) return null;
  return Math.min(total, Math.max(1, Math.floor(pageInPara)));
}

export interface ValidationResult<T> {
  valid: boolean;
  errors: string[];
  dataset?: T;
}

/**
 * Strictly validates a 15-Line Indo-Pak Mushaf JSON payload.
 * Mirrors the 15-line schema rule: each page must have lines 1..15,
 * and every "text" line must contain non-empty ayah segments.
 */
export function validateMushafDataset(raw: unknown): ValidationResult<MushafDataset> {
  const errors: string[] = [];

  if (!raw || typeof raw !== 'object') {
    return { valid: false, errors: ['Root JSON must be an object.'] };
  }

  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.pages) || obj.pages.length === 0) {
    return { valid: false, errors: ['"pages" must be a non-empty array.'] };
  }

  const datasetVerified = Boolean(obj.verified);
  const seenPages = new Set<number>();
  const normalizedPages: MushafPage[] = [];

  for (let i = 0; i < obj.pages.length; i++) {
    const page = obj.pages[i] as Record<string, unknown>;
    if (!page || typeof page !== 'object') {
      errors.push(`Page index ${i}: Invalid page object.`);
      continue;
    }

    const pNum = Number(page.page_number ?? page.online_page);
    const jNum = Number(page.juz_number);

    if (!Number.isInteger(pNum) || pNum < 1 || pNum > 611) {
      errors.push(`Page index ${i}: Invalid page_number (${String(page.page_number)}).`);
      continue;
    }
    if (seenPages.has(pNum)) {
      errors.push(`Page ${pNum}: Duplicate page_number.`);
      continue;
    }
    seenPages.add(pNum);

    if (!Number.isInteger(jNum) || jNum < 1 || jNum > 30) {
      errors.push(`Page ${pNum}: Invalid juz_number (${String(page.juz_number)}).`);
      continue;
    }

    const lines = page.lines;
    if (!Array.isArray(lines) || lines.length !== 15) {
      errors.push(
        `Page ${pNum}: Expected strictly 15 lines, found ${Array.isArray(lines) ? lines.length : 0}.`
      );
      continue;
    }

    const lineNums = lines.map((l: any) => Number(l?.line_number));
    const expectedNums = Array.from({ length: 15 }, (_, idx) => idx + 1);
    if (lineNums.some((n, idx) => n !== expectedNums[idx])) {
      errors.push(`Page ${pNum}: Line numbers must be strictly 1..15 in order.`);
      continue;
    }

    let pageHasLineError = false;
    const normalizedLines = lines.map((l: any) => {
      const lineNum = Number(l.line_number);
      const lineType = l.line_type as MushafLineType;

      if (!VALID_LINE_TYPES.has(lineType)) {
        errors.push(`Page ${pNum}, Line ${lineNum}: Invalid line_type "${String(l.line_type)}".`);
        pageHasLineError = true;
      }

      const rawSegments = Array.isArray(l.segments) ? l.segments : [];
      if (lineType === 'text' && rawSegments.length === 0) {
        errors.push(`Page ${pNum}, Line ${lineNum}: Missing ayah segments on text line.`);
        pageHasLineError = true;
      }

      const segments = rawSegments.map((seg: any, sIdx: number) => {
        const sNum = Number(seg?.surah_number);
        const aNum = Number(seg?.ayah_number);
        if (!Number.isInteger(sNum) || sNum < 1 || sNum > 114 || !Number.isInteger(aNum) || aNum < 1) {
          errors.push(
            `Page ${pNum}, Line ${lineNum}, Segment ${sIdx}: Invalid surah_number or ayah_number.`
          );
          pageHasLineError = true;
        }
        return {
          surah_number: sNum,
          ayah_number: aNum,
          line_number: lineNum,
          page_number: pNum,
          is_ayah_start: Boolean(seg?.is_ayah_start),
          is_ayah_end: Boolean(seg?.is_ayah_end),
          ...(typeof seg?.text_ar === 'string' ? { text_ar: seg.text_ar } : {}),
          ...(typeof seg?.word_count === 'number' ? { word_count: seg.word_count } : {}),
        };
      });

      return {
        line_number: lineNum,
        line_type: lineType,
        region: getPageRegion(lineNum),
        segments,
      };
    });

    if (!pageHasLineError) {
      const verifiedRec = getVerifiedPageRecord(pNum);
      const pageStatus =
        typeof page.verification_status === 'string'
          ? page.verification_status
          : datasetVerified
          ? 'verified'
          : 'sample';

      normalizedPages.push({
        page_number: pNum,
        print_page:
          typeof page.print_page === 'number'
            ? page.print_page
            : verifiedRec?.print_page,
        juz_number: jNum,
        decade: getDecadeForJuz(jNum),
        verification_status: pageStatus,
        lines: normalizedLines,
      });
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  normalizedPages.sort((a, b) => a.page_number - b.page_number);

  return {
    valid: true,
    errors: [],
    dataset: {
      version: String(obj.version || '1.0.0'),
      script: 'indopak-15-line',
      verified: datasetVerified,
      is_sample: Boolean(obj.is_sample),
      ...(typeof obj.source === 'string' ? { source: obj.source } : {}),
      ...(typeof obj.note === 'string' ? { note: obj.note } : {}),
      pages: normalizedPages,
    },
  };
}

/**
 * Strictly validates a Mutashabihat JSON payload, including decade consistency.
 */
export function validateMutashabihatDataset(raw: unknown): ValidationResult<MutashabihatDataset> {
  const errors: string[] = [];

  if (!raw || typeof raw !== 'object') {
    return { valid: false, errors: ['Root JSON must be an object.'] };
  }

  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.entries)) {
    return { valid: false, errors: ['"entries" must be an array.'] };
  }

  const seenIds = new Set<string>();
  const normalizedEntries: MutashabihatEntry[] = [];

  for (let i = 0; i < obj.entries.length; i++) {
    const entry = obj.entries[i] as Record<string, unknown>;
    if (!entry || typeof entry !== 'object') {
      errors.push(`Entry index ${i}: Invalid entry object.`);
      continue;
    }

    const id = String(entry.id || '').trim();
    if (!id) {
      errors.push(`Entry index ${i}: Missing id.`);
      continue;
    }
    if (seenIds.has(id)) {
      errors.push(`Entry "${id}": Duplicate id.`);
      continue;
    }
    seenIds.add(id);

    const pSurah = Number(entry.primary_surah);
    const pAyah = Number(entry.primary_ayah);
    const juz = Number(entry.juz_number);
    const type = entry.type as MutashabihatType;
    const difficulty = Number(entry.difficulty);

    if (!Number.isInteger(pSurah) || pSurah < 1 || pSurah > 114) {
      errors.push(`Entry "${id}": Invalid primary_surah.`);
      continue;
    }
    if (!Number.isInteger(pAyah) || pAyah < 1) {
      errors.push(`Entry "${id}": Invalid primary_ayah.`);
      continue;
    }
    if (!Number.isInteger(juz) || juz < 1 || juz > 30) {
      errors.push(`Entry "${id}": Invalid juz_number.`);
      continue;
    }
    if (!VALID_MUTASHABIHAT_TYPES.has(type)) {
      errors.push(`Entry "${id}": Invalid mutashabihat type "${String(entry.type)}".`);
      continue;
    }
    if (![1, 2, 3, 4, 5].includes(difficulty)) {
      errors.push(`Entry "${id}": difficulty must be 1..5.`);
      continue;
    }

    const expectedDecade = getDecadeForJuz(juz);
    const declaredDecade = (entry.decade as DecadeId) || expectedDecade;
    if (declaredDecade !== expectedDecade) {
      errors.push(
        `Entry "${id}": Declared decade "${declaredDecade}" does not match juz ${juz} (${expectedDecade}).`
      );
      continue;
    }

    if (!Array.isArray(entry.references) || entry.references.length === 0) {
      errors.push(`Entry "${id}": Must contain at least one reference.`);
      continue;
    }

    const refs = entry.references.map((r: any, rIdx: number) => {
      const rSurah = Number(r?.surah_number);
      const rAyah = Number(r?.ayah_number);
      const rJuz = Number(r?.juz_number);
      if (
        !Number.isInteger(rSurah) ||
        rSurah < 1 ||
        rSurah > 114 ||
        !Number.isInteger(rAyah) ||
        rAyah < 1 ||
        !Number.isInteger(rJuz) ||
        rJuz < 1 ||
        rJuz > 30
      ) {
        errors.push(
          `Entry "${id}", Reference ${rIdx}: Invalid surah_number, ayah_number, or juz_number.`
        );
      }
      const refPage =
        typeof r?.page_number === 'number'
          ? r.page_number
          : findVerifiedPageForVerse(rSurah, rAyah, false)?.online_page;
      const refPrintPage =
        typeof r?.print_page === 'number'
          ? r.print_page
          : refPage
          ? getVerifiedPageRecord(refPage)?.print_page
          : undefined;

      return {
        surah_number: rSurah,
        ayah_number: rAyah,
        juz_number: rJuz,
        ...(refPage !== undefined ? { page_number: refPage } : {}),
        ...(refPrintPage !== undefined ? { print_page: refPrintPage } : {}),
        ...(typeof r?.snippet_ar === 'string' ? { snippet_ar: r.snippet_ar } : {}),
      };
    });

    const isVerified =
      entry.verification_status === 'verified' || Boolean(entry.verified);
    const entryOnlinePage =
      typeof entry.page_number === 'number'
        ? entry.page_number
        : findVerifiedPageForVerse(pSurah, pAyah, false)?.online_page;
    const entryPrintPage =
      typeof entry.print_page === 'number'
        ? entry.print_page
        : entryOnlinePage
        ? getVerifiedPageRecord(entryOnlinePage)?.print_page
        : undefined;

    normalizedEntries.push({
      id,
      primary_surah: pSurah,
      primary_ayah: pAyah,
      juz_number: juz,
      decade: expectedDecade,
      ...(entryOnlinePage !== undefined ? { page_number: entryOnlinePage } : {}),
      ...(entryPrintPage !== undefined ? { print_page: entryPrintPage } : {}),
      type,
      difficulty: difficulty as 1 | 2 | 3 | 4 | 5,
      ...(typeof entry.note_bn === 'string' ? { note_bn: entry.note_bn } : {}),
      verified: isVerified,
      verification_status:
        typeof entry.verification_status === 'string'
          ? entry.verification_status
          : isVerified
          ? 'verified'
          : 'sample',
      references: refs,
    });
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    dataset: {
      version: String(obj.version || '1.0.0'),
      verified: Boolean(obj.verified),
      is_sample: Boolean(obj.is_sample),
      ...(typeof obj.note === 'string' ? { note: obj.note } : {}),
      entries: normalizedEntries,
    },
  };
}

export interface LineOccurrence {
  page_number: number;
  print_page?: number;
  line_number: number;
  juz_number: number;
  decade: DecadeId;
  region: PageRegion;
}

export interface MushafIndex {
  dataset: MushafDataset;
  pagesByNumber: Map<number, MushafPage>;
  /** Key: "surah:ayah" -> ordered physical line occurrences */
  ayahOccurrences: Map<string, LineOccurrence[]>;
  /** Key: surah_number -> sorted unique ayah numbers present in dataset */
  surahAyahs: Map<number, number[]>;
}

/**
 * Builds an in-memory lookup index from a validated MushafDataset
 * for O(1) ayah-to-line and cross-page line count calculations.
 */
export function buildMushafIndex(dataset: MushafDataset): MushafIndex {
  const pagesByNumber = new Map<number, MushafPage>();
  const ayahOccurrences = new Map<string, LineOccurrence[]>();
  const surahAyahSet = new Map<number, Set<number>>();

  const sortedPages = [...dataset.pages].sort((a, b) => a.page_number - b.page_number);

  for (const page of sortedPages) {
    pagesByNumber.set(page.page_number, page);
    const decade = page.decade || getDecadeForJuz(page.juz_number);
    const printPage =
      page.print_page ?? getVerifiedPageRecord(page.page_number)?.print_page;

    for (const line of page.lines) {
      if (line.line_type !== 'text') continue;
      const region = line.region || getPageRegion(line.line_number);

      for (const seg of line.segments) {
        const key = `${seg.surah_number}:${seg.ayah_number}`;
        const list = ayahOccurrences.get(key) || [];

        const alreadyRecorded = list.some(
          (occ) => occ.page_number === page.page_number && occ.line_number === line.line_number
        );
        if (!alreadyRecorded) {
          list.push({
            page_number: page.page_number,
            print_page: printPage,
            line_number: line.line_number,
            juz_number: page.juz_number,
            decade,
            region,
          });
          ayahOccurrences.set(key, list);
        }

        const set = surahAyahSet.get(seg.surah_number) || new Set<number>();
        set.add(seg.ayah_number);
        surahAyahSet.set(seg.surah_number, set);
      }
    }
  }

  const surahAyahs = new Map<number, number[]>();
  surahAyahSet.forEach((set, surahNum) => {
    surahAyahs.set(
      surahNum,
      Array.from(set).sort((a, b) => a - b)
    );
  });

  return {
    dataset,
    pagesByNumber,
    ayahOccurrences,
    surahAyahs,
  };
}

/**
 * Calculates exact Mushaf line metrics for an ayah range within a surah,
 * accurately counting unique physical lines across page boundaries.
 * Returns null if any ayah in the range is missing from the loaded dataset.
 */
export function calculateAyahRangeLines(
  index: MushafIndex,
  surahNumber: number,
  fromAyah: number,
  toAyah: number
): AyahRangeLineMetrics | null {
  if (fromAyah > toAyah || fromAyah < 1) return null;

  const uniqueLines = new Set<string>();
  const pagesSet = new Set<number>();
  let firstOcc: LineOccurrence | null = null;
  let lastOcc: LineOccurrence | null = null;

  for (let ayah = fromAyah; ayah <= toAyah; ayah++) {
    const occs = index.ayahOccurrences.get(`${surahNumber}:${ayah}`);
    if (!occs || occs.length === 0) {
      return null;
    }

    for (const occ of occs) {
      uniqueLines.add(`${occ.page_number}:${occ.line_number}`);
      pagesSet.add(occ.page_number);

      if (
        !firstOcc ||
        occ.page_number < firstOcc.page_number ||
        (occ.page_number === firstOcc.page_number && occ.line_number < firstOcc.line_number)
      ) {
        firstOcc = occ;
      }

      if (
        !lastOcc ||
        occ.page_number > lastOcc.page_number ||
        (occ.page_number === lastOcc.page_number && occ.line_number > lastOcc.line_number)
      ) {
        lastOcc = occ;
      }
    }
  }

  if (!firstOcc || !lastOcc) return null;

  const pagesCovered = Array.from(pagesSet).sort((a, b) => a - b);

  return {
    surah_number: surahNumber,
    from_ayah: fromAyah,
    to_ayah: toAyah,
    start_page: firstOcc.page_number,
    end_page: lastOcc.page_number,
    start_print_page:
      firstOcc.print_page ?? getVerifiedPageRecord(firstOcc.page_number)?.print_page,
    end_print_page:
      lastOcc.print_page ?? getVerifiedPageRecord(lastOcc.page_number)?.print_page,
    start_line: firstOcc.line_number,
    end_line: lastOcc.line_number,
    line_count: uniqueLines.size,
    start_region: firstOcc.region,
    juz_number: firstOcc.juz_number,
    decade: firstOcc.decade,
    crosses_page: firstOcc.page_number !== lastOcc.page_number,
    pages_covered: pagesCovered,
  };
}

// --- JSON Import / Sample Fallback Adapters ---

function safeGetStorage(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {
    // Ignore storage access failures
  }
  return null;
}

function safeSetStorage(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Ignore quota/access errors
  }
}

function safeRemoveStorage(key: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getSampleMushafDataset(): MushafDataset {
  const res = validateMushafDataset(sampleMushafRaw);
  if (!res.valid || !res.dataset) {
    throw new Error(`Sample Mushaf dataset is invalid: ${res.errors.join('; ')}`);
  }
  return res.dataset;
}

export function getSampleMutashabihatDataset(): MutashabihatDataset {
  const res = validateMutashabihatDataset(sampleMutashabihatRaw);
  if (!res.valid || !res.dataset) {
    throw new Error(`Sample Mutashabihat dataset is invalid: ${res.errors.join('; ')}`);
  }
  return res.dataset;
}

let cachedDefaultMutashabihat: MutashabihatDataset | null = null;
let cachedFullMushaf: MushafDataset | null = null;

/**
 * Dynamically imports and validates data/mushaf_15line_full.json (all 610 pages)
 * so Vite code-splits the 2.1 MB dataset out of the main application bundle.
 */
export async function loadFullMushafDataset(): Promise<MushafDataset> {
  if (cachedFullMushaf) return cachedFullMushaf;
  const mod = await import('../data/mushaf_15line_full.json');
  const res = validateMushafDataset(mod.default ?? mod);
  if (!res.valid || !res.dataset) {
    throw new Error(`Full 15-Line Mushaf dataset is invalid: ${res.errors.join('; ')}`);
  }
  cachedFullMushaf = res.dataset;
  return cachedFullMushaf;
}

export async function loadActiveMushafDataset(): Promise<MushafDataset> {
  const stored = safeGetStorage(MUSHAF_STORAGE_KEY);
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      const res = validateMushafDataset(parsed);
      if (res.valid && res.dataset) return res.dataset;
    } catch {
      // Fallback to full 610-page Mushaf dataset
    }
  }
  return loadFullMushafDataset();
}

/**
 * Dynamically imports and validates data/mutashabihat_db.json so Vite code-splits
 * the large dataset out of the main application bundle.
 */
export async function loadDefaultMutashabihatDataset(): Promise<MutashabihatDataset> {
  if (cachedDefaultMutashabihat) return cachedDefaultMutashabihat;
  const mod = await import('../data/mutashabihat_db.json');
  const res = validateMutashabihatDataset(mod.default ?? mod);
  if (!res.valid || !res.dataset) {
    throw new Error(`Mutashabihat DB is invalid: ${res.errors.join('; ')}`);
  }
  cachedDefaultMutashabihat = res.dataset;
  return cachedDefaultMutashabihat;
}

export async function loadActiveMutashabihatDataset(): Promise<MutashabihatDataset> {
  const stored = safeGetStorage(MUTASHABIHAT_STORAGE_KEY);
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      const res = validateMutashabihatDataset(parsed);
      if (res.valid && res.dataset) return res.dataset;
    } catch {
      // Fallback to default verified CC0 Mutashabihat DB
    }
  }
  return loadDefaultMutashabihatDataset();
}

export function getActiveMushafDataset(): MushafDataset {
  const stored = safeGetStorage(MUSHAF_STORAGE_KEY);
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      const res = validateMushafDataset(parsed);
      if (res.valid && res.dataset) return res.dataset;
    } catch {
      // Fallback to sample dataset synchronously; call loadActiveMushafDataset() for full 610 pages
    }
  }
  return cachedFullMushaf || getSampleMushafDataset();
}

export function importMushafJson(jsonText: string): ValidationResult<MushafDataset> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    return {
      valid: false,
      errors: [err instanceof Error ? err.message : 'Invalid JSON syntax.'],
    };
  }
  const result = validateMushafDataset(parsed);
  if (result.valid && result.dataset) {
    safeSetStorage(MUSHAF_STORAGE_KEY, JSON.stringify(result.dataset));
  }
  return result;
}

export async function resetMushafDatasetToDefault(): Promise<MushafDataset> {
  safeRemoveStorage(MUSHAF_STORAGE_KEY);
  return loadFullMushafDataset();
}

export function resetMushafDatasetToSample(): MushafDataset {
  safeRemoveStorage(MUSHAF_STORAGE_KEY);
  return getSampleMushafDataset();
}

export function getActiveMutashabihatDataset(): MutashabihatDataset {
  const stored = safeGetStorage(MUTASHABIHAT_STORAGE_KEY);
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      const res = validateMutashabihatDataset(parsed);
      if (res.valid && res.dataset) return res.dataset;
    } catch {
      // Fallback to sample dataset synchronously; call loadActiveMutashabihatDataset() for full DB
    }
  }
  return cachedDefaultMutashabihat || getSampleMutashabihatDataset();
}

export function importMutashabihatJson(jsonText: string): ValidationResult<MutashabihatDataset> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    return {
      valid: false,
      errors: [err instanceof Error ? err.message : 'Invalid JSON syntax.'],
    };
  }
  const result = validateMutashabihatDataset(parsed);
  if (result.valid && result.dataset) {
    safeSetStorage(MUTASHABIHAT_STORAGE_KEY, JSON.stringify(result.dataset));
  }
  return result;
}

export async function resetMutashabihatDatasetToDefault(): Promise<MutashabihatDataset> {
  safeRemoveStorage(MUTASHABIHAT_STORAGE_KEY);
  return loadDefaultMutashabihatDataset();
}

export function resetMutashabihatDatasetToSample(): MutashabihatDataset {
  safeRemoveStorage(MUTASHABIHAT_STORAGE_KEY);
  return getSampleMutashabihatDataset();
}
