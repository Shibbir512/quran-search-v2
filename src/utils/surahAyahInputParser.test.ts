import { describe, expect, it } from 'vitest';
import {
  detectSurahAyahShorthand,
  parseSurahAyahRangeInput,
  resolvePrintPageForSurahAyah,
} from '../../utils/surahAyahInputParser';

describe('surahAyahInputParser (Offline Surah + Ayah Range Quick-Fetch)', () => {
  it('parses shorthand English and Bengali digits, dashes, single ayah, and space separator', () => {
    expect(detectSurahAyahShorthand('2:220-222')).toEqual({ surah: 2, fromAyah: 220, toAyah: 222 });
    expect(parseSurahAyahRangeInput('2:220-222')).toMatchObject({
      ok: true,
      value: { surah: 2, fromAyah: 220, toAyah: 222, surahAyahCount: 286 },
    });
    expect(parseSurahAyahRangeInput('২:২২০–২২২')).toMatchObject({
      ok: true,
      value: { surah: 2, fromAyah: 220, toAyah: 222 },
    });
    expect(parseSurahAyahRangeInput('114:1-6')).toMatchObject({
      ok: true,
      value: { surah: 114, fromAyah: 1, toAyah: 6, surahAyahCount: 6 },
    });
    expect(parseSurahAyahRangeInput('২:২৫৫')).toMatchObject({
      ok: true,
      value: { surah: 2, fromAyah: 255, toAyah: 255 },
    });
    expect(parseSurahAyahRangeInput('2 220—222')).toMatchObject({
      ok: true,
      value: { surah: 2, fromAyah: 220, toAyah: 222 },
    });
  });

  it('supports separate fields with blank toAyah defaulting to a single ayah and inline ranges', () => {
    expect(parseSurahAyahRangeInput('২', '২৫৫', '')).toMatchObject({
      ok: true,
      value: { surah: 2, fromAyah: 255, toAyah: 255 },
    });
    expect(parseSurahAyahRangeInput('2', '220', '222')).toMatchObject({
      ok: true,
      value: { surah: 2, fromAyah: 220, toAyah: 222 },
    });
    expect(parseSurahAyahRangeInput('২', '২২০–২২২', '')).toMatchObject({
      ok: true,
      value: { surah: 2, fromAyah: 220, toAyah: 222 },
    });
  });

  it('validates Surah and ayah boundaries with clear Bangla errors', () => {
    const s0 = parseSurahAyahRangeInput('0:1-2');
    expect(s0.ok).toBe(false);
    if (!s0.ok) expect(s0.errorBn).toContain('১ থেকে ১১৪');

    const s115 = parseSurahAyahRangeInput('115:1-2');
    expect(s115.ok).toBe(false);
    if (!s115.ok) expect(s115.errorBn).toContain('১ থেকে ১১৪');

    const overAyah = parseSurahAyahRangeInput('2:287');
    expect(overAyah.ok).toBe(false);
    if (!overAyah.ok) expect(overAyah.errorBn).toContain('২৮৬');

    const reversed = parseSurahAyahRangeInput('2', '225', '220');
    expect(reversed.ok).toBe(false);
    if (!reversed.ok) expect(reversed.errorBn).toContain('বড়');

    const missingFrom = parseSurahAyahRangeInput('2', '', '');
    expect(missingFrom.ok).toBe(false);
  });

  it('resolves (surah, fromAyah) to exact local 15-line Mushaf printPage (2..611)', () => {
    expect(resolvePrintPageForSurahAyah(1, 1)).toBe(2);
    expect(resolvePrintPageForSurahAyah(2, 1)).toBe(3);
    expect(resolvePrintPageForSurahAyah(2, 255)).toBe(43);
    expect(resolvePrintPageForSurahAyah(114, 6)).toBe(611);
    expect(resolvePrintPageForSurahAyah(115, 1)).toBeNull();
  });
});
