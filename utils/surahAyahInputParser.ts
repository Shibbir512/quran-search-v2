/**
 * Shared offline Surah + Ayah range parser and validator.
 *
 * - Supports English (`0-9`) and Bengali (`০-৯`) numerals everywhere.
 * - Accepts shorthand strings (`"2:220-222"`, `"২:২২০–২২২"`, `"2:255"`, `"2 220-222"`)
 *   and separate field inputs (`surahInput`, `fromAyahInput`, `toAyahInput`).
 * - Validates Surah (`1..114`) and ayah bounds (`1..surah.ayahCount`) strictly
 *   against `utils/surahData.ts`, returning clear Bangla errors.
 */
import {
  getSurahByNumber,
  parseBanglaOrEnglishInt,
  toBanglaDigits,
  toEnglishDigits,
} from './surahData';
import { findVerifiedPageForVerse } from './mushafDataStore';

export interface ParsedSurahAyahRange {
  surah: number;
  fromAyah: number;
  toAyah: number;
  surahNameBn: string;
  surahAyahCount: number;
}

export type SurahAyahParseResult =
  | { ok: true; value: ParsedSurahAyahRange }
  | { ok: false; errorBn: string };

/**
 * Normalizes Bengali digits and typographic dashes (`–`, `—`, `−`) into ASCII.
 */
export function normalizeRangeText(raw: string): string {
  return toEnglishDigits(String(raw ?? ''))
    .replace(/[–—−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Detects a shorthand Surah:Ayah or Surah:From-To string such as
 * `"2:220-222"`, `"২:২২০–২২২"`, `"2:255"`, or `"2 220-222"`.
 * Returns `null` if the string does not look like a full shorthand reference.
 */
export function detectSurahAyahShorthand(
  raw: string
): { surah: number; fromAyah: number; toAyah: number } | null {
  const clean = normalizeRangeText(raw);
  if (!clean) return null;

  // Match "2:220-222", "2:255", "2 : 220 - 222", or "2 220-222"
  const match = clean.match(/^(\d{1,3})\s*(?::|\s)\s*(\d{1,3})(?:\s*-\s*(\d{1,3}))?$/);
  if (!match) return null;

  const surah = parseInt(match[1], 10);
  const fromAyah = parseInt(match[2], 10);
  const toAyah = match[3] ? parseInt(match[3], 10) : fromAyah;

  if (!Number.isFinite(surah) || !Number.isFinite(fromAyah) || !Number.isFinite(toAyah)) {
    return null;
  }
  return { surah, fromAyah, toAyah };
}

/**
 * Validates a numeric `(surah, fromAyah, toAyah)` triple against `surahData.ts`.
 */
export function validateSurahAyahRange(
  surah: number,
  fromAyah: number,
  toAyah: number
): SurahAyahParseResult {
  if (!Number.isInteger(surah) || surah < 1 || surah > 114) {
    return { ok: false, errorBn: 'সূরা নম্বর ১ থেকে ১১৪-এর মধ্যে হতে হবে।' };
  }
  const info = getSurahByNumber(surah);
  if (!info) {
    return { ok: false, errorBn: 'সূরা নম্বর ১ থেকে ১১৪-এর মধ্যে হতে হবে।' };
  }
  if (!Number.isInteger(fromAyah) || fromAyah < 1 || !Number.isInteger(toAyah) || toAyah < 1) {
    return { ok: false, errorBn: 'আয়াত নম্বর ১ বা তার বেশি হতে হবে।' };
  }
  if (fromAyah > toAyah) {
    return { ok: false, errorBn: 'শুরুর আয়াত শেষের আয়াতের চেয়ে বড় হতে পারবে না।' };
  }
  if (fromAyah > info.ayahCount || toAyah > info.ayahCount) {
    return {
      ok: false,
      errorBn: `সূরা ${info.nameBn}-তে মোট ${toBanglaDigits(info.ayahCount)}টি আয়াত রয়েছে।`,
    };
  }
  return {
    ok: true,
    value: {
      surah,
      fromAyah,
      toAyah,
      surahNameBn: info.nameBn,
      surahAyahCount: info.ayahCount,
    },
  };
}

/**
 * Parses either a shorthand string (`"2:220-222"`, `"২:২২০–২২২"`, `"2:255"`, `"2 220-222"`)
 * OR separate fields `(surahInput, fromAyahInput, toAyahInput)` (if `toAyahInput` is blank,
 * defaults `toAyah = fromAyah`; if `fromAyahInput` contains a range like `"220-222"`, splits it).
 */
export function parseSurahAyahRangeInput(
  surahOrShorthand: string,
  fromAyahInput?: string,
  toAyahInput?: string
): SurahAyahParseResult {
  const fromClean = normalizeRangeText(fromAyahInput ?? '');
  const toClean = normalizeRangeText(toAyahInput ?? '');

  // Check if shorthand was pasted/typed into surahOrShorthand OR into fromAyahInput
  const shorthandFromSurah = detectSurahAyahShorthand(surahOrShorthand);
  if (shorthandFromSurah && !fromClean && !toClean) {
    return validateSurahAyahRange(
      shorthandFromSurah.surah,
      shorthandFromSurah.fromAyah,
      shorthandFromSurah.toAyah
    );
  }

  const shorthandFromRange = detectSurahAyahShorthand(fromClean);
  if (shorthandFromRange && !toClean) {
    return validateSurahAyahRange(
      shorthandFromRange.surah,
      shorthandFromRange.fromAyah,
      shorthandFromRange.toAyah
    );
  }

  // Parse Surah number
  const surahNum = parseBanglaOrEnglishInt(surahOrShorthand);
  if (surahNum === null) {
    if (shorthandFromSurah) {
      return validateSurahAyahRange(
        shorthandFromSurah.surah,
        shorthandFromSurah.fromAyah,
        shorthandFromSurah.toAyah
      );
    }
    return { ok: false, errorBn: 'সূরা নম্বর ১ থেকে ১১৪-এর মধ্যে হতে হবে।' };
  }

  if (surahNum < 1 || surahNum > 114) {
    return { ok: false, errorBn: 'সূরা নম্বর ১ থেকে ১১৪-এর মধ্যে হতে হবে।' };
  }

  if (!fromClean) {
    return { ok: false, errorBn: 'শুরুর আয়াত নম্বর লিখুন।' };
  }

  // Allow range string inside fromAyahInput (e.g. "220-222") when toAyahInput is empty
  const inlineRangeMatch = fromClean.match(/^(\d{1,3})\s*-\s*(\d{1,3})$/);
  if (inlineRangeMatch && !toClean) {
    return validateSurahAyahRange(
      surahNum,
      parseInt(inlineRangeMatch[1], 10),
      parseInt(inlineRangeMatch[2], 10)
    );
  }

  const fromNum = parseBanglaOrEnglishInt(fromClean);
  if (fromNum === null) {
    return { ok: false, errorBn: 'সঠিক শুরুর আয়াত নম্বর লিখুন।' };
  }

  const toNum = toClean ? parseBanglaOrEnglishInt(toClean) : fromNum;
  if (toNum === null) {
    return { ok: false, errorBn: 'সঠিক শেষের আয়াত নম্বর লিখুন।' };
  }

  return validateSurahAyahRange(surahNum, fromNum, toNum);
}

/**
 * Resolves the exact verified 15-line Mushaf `printPage` (2..611) where `(surah, ayah)`
 * starts using our local 610-page mapping table (`data/mushaf_pages_15line.json`).
 */
export function resolvePrintPageForSurahAyah(surah: number, ayah: number): number | null {
  const rec = findVerifiedPageForVerse(surah, ayah, false);
  if (!rec) return null;
  return rec.print_page ?? rec.online_page + 1;
}
