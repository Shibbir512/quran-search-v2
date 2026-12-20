import { toBanglaDigits } from './surahData';
import { normalizeArabicWordWhitespace } from './arabicTrim';

export interface SurahAyahText {
  ayah: number;
  arabic: string;
}

const surahCache = new Map<number, SurahAyahText[]>();
const inFlightRequests = new Map<number, Promise<SurahAyahText[]>>();

async function fetchWithTimeout(url: string, timeoutMs = 12000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches and caches all ayahs of a surah in Indo-Pak script from api.alquran.cloud.
 * Deduplicates concurrent requests and retries transient failures with backoff.
 */
export async function fetchSurahVerses(surahNum: number, maxRetries = 3): Promise<SurahAyahText[]> {
  const cached = surahCache.get(surahNum);
  if (cached) return cached;

  const pending = inFlightRequests.get(surahNum);
  if (pending) return pending;

  const promise = (async () => {
    const url = `https://api.alquran.cloud/v1/surah/${surahNum}/quran-indopak`;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const response = await fetchWithTimeout(url, 12000);
        if (!response.ok) {
          throw new Error(
            `সার্ভার থেকে সূরা ${toBanglaDigits(surahNum)} লোড করা যায়নি (HTTP ${response.status})।`
          );
        }

        const data = await response.json();
        if (data.code !== 200 || !Array.isArray(data.data?.ayahs) || data.data.ayahs.length === 0) {
          throw new Error('কুরআন API থেকে সঠিক ডাটা পাওয়া যায়নি।');
        }

        const parsed: SurahAyahText[] = data.data.ayahs.map((ayah: any) => ({
          ayah: Number(ayah.numberInSurah),
          arabic: normalizeArabicWordWhitespace(String(ayah.text || '')),
        }));

        surahCache.set(surahNum, parsed);
        return parsed;
      } catch (err) {
        lastError = err;
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 350 * attempt));
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(`সূরা ${toBanglaDigits(surahNum)} লোড করা যায়নি।`);
  })();

  inFlightRequests.set(surahNum, promise);
  try {
    return await promise;
  } finally {
    inFlightRequests.delete(surahNum);
  }
}

/**
 * Pre-fetches a set of unique surah numbers with bounded concurrency.
 */
export async function prefetchSurahs(
  surahNumbers: number[],
  concurrency = 4,
  onProgress?: (loaded: number, total: number) => void
): Promise<{ loaded: number; failedSurahs: number[] }> {
  const unique = Array.from(new Set(surahNumbers)).filter((n) => !surahCache.has(n));
  const total = unique.length;
  if (total === 0) {
    onProgress?.(0, 0);
    return { loaded: 0, failedSurahs: [] };
  }

  let cursor = 0;
  let completed = 0;
  const failedSurahs: number[] = [];

  const workers = Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (cursor < total) {
      const idx = cursor++;
      const sNum = unique[idx];
      try {
        await fetchSurahVerses(sNum);
      } catch {
        failedSurahs.push(sNum);
      } finally {
        completed++;
        onProgress?.(completed, total);
      }
    }
  });

  await Promise.all(workers);
  return { loaded: total - failedSurahs.length, failedSurahs };
}

/**
 * Builds combined Arabic text for a contiguous ayah range using cached/fetched surah verses.
 */
export async function fetchAyahRangeText(
  surahNum: number,
  fromAyah: number,
  toAyah: number
): Promise<string> {
  const ayahs = await fetchSurahVerses(surahNum);
  return ayahs
    .filter((a) => a.ayah >= fromAyah && a.ayah <= toAyah)
    .map((a) => a.arabic)
    .join(' ۝ ');
}

/**
 * Synchronously returns cached verses for a surah, if already loaded.
 */
export function getCachedSurahVerses(surahNum: number): SurahAyahText[] | null {
  return surahCache.get(surahNum) ?? null;
}

/**
 * Synchronously builds combined Arabic text from already-cached surah verses.
 */
export function getCachedAyahRangeText(
  surahNum: number,
  fromAyah: number,
  toAyah: number
): string | null {
  const ayahs = surahCache.get(surahNum);
  if (!ayahs) return null;
  const matched = ayahs
    .filter((a) => a.ayah >= fromAyah && a.ayah <= toAyah)
    .map((a) => a.arabic);
  return matched.length > 0 ? matched.join(' ۝ ') : null;
}
