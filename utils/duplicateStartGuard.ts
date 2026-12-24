/**
 * Exact-Duplicate Start Guard & Surah-Start Rendered Prefix Guard (O(1) lookups).
 *
 * - Mid-surah exact duplicates (`from_ayah > 1`): strictly blocked when the normalized
 *   full-ayah text appears 2+ times anywhere in the Qur'an.
 * - Surah starts (`from_ayah === 1`): allowed (e.g., Huruf Muqatta'at `2:1`, `3:1`, `26:1`,
 *   `45:1`, `46:1`) and validated against the rendered 8-word opening prefix flowing into
 *   ayah 2/3. Colliding surahs (`59`/`61` -> 12 words, `62`/`64` -> 9 words) auto-extend
 *   up to 16 words via `getSurahOpeningPrefixMinWords(surah)`.
 */
import duplicateAyahsData from '../data/duplicate_ayahs.json';

interface DuplicateAyahsDataset {
  version: string;
  total_ayahs_scanned: number;
  total_groups: number;
  total_duplicate_ayahs: number;
  duplicate_ayahs: string[];
  surah_opening_min_words?: Record<string, number>;
  surah_opening_prefix_collisions?: Array<{
    prefix_8_words: string;
    surahs: number[];
    entries: Array<{
      surah: number;
      min_unique_words: number;
      unique_within_16: boolean;
      prefix_at_min: string;
    }>;
  }>;
}

const dataset = duplicateAyahsData as DuplicateAyahsDataset;

const EXACT_DUPLICATE_AYAH_SET: ReadonlySet<string> = new Set(
  Array.isArray(dataset.duplicate_ayahs) ? dataset.duplicate_ayahs : []
);

const SURAH_OPENING_MIN_WORDS_MAP: ReadonlyMap<number, number> = (() => {
  const map = new Map<number, number>();
  const raw = dataset.surah_opening_min_words || {};
  for (const [surahKey, minWords] of Object.entries(raw)) {
    const sNum = Number(surahKey);
    const wNum = Number(minWords);
    if (Number.isFinite(sNum) && Number.isFinite(wNum) && wNum > 8) {
      map.set(sNum, Math.min(16, Math.floor(wNum)));
    }
  }
  return map;
})();

/**
 * Returns true if `"surah:ayah"` is an exact verbatim duplicate ayah elsewhere in the Qur'an.
 * Uses a precomputed Set for O(1) lookup.
 */
export function isExactDuplicateStartAyah(surah: number, ayah: number): boolean {
  if (!Number.isFinite(surah) || !Number.isFinite(ayah)) return false;
  return EXACT_DUPLICATE_AYAH_SET.has(`${surah}:${ayah}`);
}

/**
 * Returns the minimum rendered opening word count required for a surah start (`from_ayah === 1`)
 * to remain globally unique across all 114 surah openings (default 8, capped at 16).
 */
export function getSurahOpeningPrefixMinWords(surah: number): number {
  if (!Number.isFinite(surah)) return 8;
  return SURAH_OPENING_MIN_WORDS_MAP.get(surah) ?? 8;
}

/**
 * Returns true if `(surah, ayah)` is allowed as a question start:
 * - Surah starts (`ayah === 1`) are ALWAYS allowed (disambiguated via rendered opening prefix).
 * - Mid-surah ayahs (`ayah > 1`) are allowed only when NOT in `duplicate_ayahs`.
 */
export function isAllowedQuestionStart(surah: number, ayah: number): boolean {
  if (!Number.isFinite(surah) || !Number.isFinite(ayah) || ayah < 1) return false;
  if (ayah === 1) return true;
  return !isExactDuplicateStartAyah(surah, ayah);
}

/**
 * Returns precomputed metadata counts for diagnostics and tests.
 */
export function getExactDuplicateAyahStats(): {
  totalAyahsScanned: number;
  totalDuplicateAyahs: number;
  totalGroups: number;
  totalSurahOpeningCollisionGroups: number;
  totalCollidingSurahs: number;
} {
  return {
    totalAyahsScanned: dataset.total_ayahs_scanned ?? 6236,
    totalDuplicateAyahs: EXACT_DUPLICATE_AYAH_SET.size,
    totalGroups: dataset.total_groups ?? 0,
    totalSurahOpeningCollisionGroups: dataset.surah_opening_prefix_collisions?.length ?? 0,
    totalCollidingSurahs: SURAH_OPENING_MIN_WORDS_MAP.size,
  };
}
