import type { PrintablePaperLike } from '../components/PaperSheetContent';
import type { PaperInput } from './questionService';
import type { QuestionItem, QuestionPaperProps } from '../src/components/QuestionPaperPrintView';
import { tajweedQuestions as bankTajweed, duaMasalaQuestions as bankDuaMasala } from './questionData';
import { dedupeRepeatedArabicPrefix, normalizeArabicWordWhitespace } from './arabicTrim';
import { TANJIM_LOGO_DATA_URI } from '../src/utils/printAssets';

function parseAsciiInt(raw: string | number | undefined, fallback = 0): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback;
  if (!raw) return fallback;
  const ascii = String(raw)
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
    .trim();
  const n = parseInt(ascii, 10);
  return Number.isFinite(n) ? n : fallback;
}

function formatSurahDisplay(raw: string | number | undefined): { surahNo: number; surahLabel?: string } {
  const str = String(raw ?? '').trim();
  if (!str) return { surahNo: 0 };
  const ascii = str.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).trim();
  if (/^\d+$/.test(ascii)) {
    return { surahNo: parseInt(ascii, 10) };
  }
  // Preserve cross-surah references cleanly (e.g. "2, 3" or "2-3")
  const firstNum = parseAsciiInt(ascii, 0);
  return { surahNo: firstNum, surahLabel: ascii };
}

function formatPageDisplay(raw: string | number | undefined): { pageNo: number; pageLabel?: string } {
  const str = String(raw ?? '').trim();
  if (!str) return { pageNo: 0 };
  const ascii = str.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).trim();
  if (/^\d+$/.test(ascii)) {
    return { pageNo: parseInt(ascii, 10) };
  }
  // Preserve cross-page ranges cleanly (e.g. "23-24")
  const firstNum = parseAsciiInt(ascii, 0);
  return { pageNo: firstNum, pageLabel: ascii };
}

/**
 * Splits trimmed Arabic text strictly on `...`, `…`, or `---` separators.
 * When no separator is present (e.g. short untrimmed ayah), keeps the full text in
 * `startText` with `endText: ''` and `isTrimmed: false` so no artificial `-----` is forced.
 */
export function splitStartEndArabic(rawText: string): {
  startText: string;
  endText: string;
  isTrimmed: boolean;
} {
  const cleaned = normalizeArabicWordWhitespace(rawText || '');
  if (!cleaned) return { startText: '', endText: '', isTrimmed: false };
  const parts = cleaned.split(/\s*(?:\.{3,}|…|-{3,})\s*/);
  if (parts.length >= 2) {
    const startPart = dedupeRepeatedArabicPrefix(parts[0].trim());
    const endPart = normalizeArabicWordWhitespace(parts.slice(1).join(' '));
    return {
      startText: startPart,
      endText: endPart,
      isTrimmed: Boolean(endPart),
    };
  }
  return {
    startText: dedupeRepeatedArabicPrefix(cleaned),
    endText: '',
    isTrimmed: false,
  };
}

/**
 * Adapts the app's SavedQuestionPaper / PaperInput record into the exact
 * QuestionPaperProps shape expected by the pre-cut A5 Landscape print template.
 * Preserves ALL questions (no slice(0, 3) truncation) and cross-page/cross-surah labels.
 */
export function toQuestionPaperProps(
  paper: PrintablePaperLike | PaperInput
): QuestionPaperProps {
  const questions: QuestionItem[] = (paper.quranQuestions || []).map((q, idx) => {
    const { startText, endText, isTrimmed } = splitStartEndArabic(q.text);
    const { surahNo, surahLabel } = formatSurahDisplay(q.surah);
    const { pageNo, pageLabel } = formatPageDisplay(q.page);
    return {
      number: idx + 1,
      surahNo,
      ...(surahLabel ? { surahLabel } : {}),
      ayahRange: String(q.ayat ?? '').trim(),
      pageNo,
      ...(pageLabel ? { pageLabel } : {}),
      startText,
      endText,
      isTrimmed,
    };
  });

  const tajweedList: string[] =
    paper.tajweedSnapshot && paper.tajweedSnapshot.length > 0
      ? paper.tajweedSnapshot.map((t) => t.text)
      : (paper.tajweedQuestionIds || [])
          .map((id) => bankTajweed.find((q) => q.id === id)?.text)
          .filter((t): t is string => Boolean(t));

  const masalaList: string[] =
    paper.duaMasalaSnapshot && paper.duaMasalaSnapshot.length > 0
      ? paper.duaMasalaSnapshot.map((m) => (m.type ? `(${m.type}) ${m.text}` : m.text))
      : (paper.duaMasalaQuestionIds || [])
          .map((id) => {
            const found = bankDuaMasala.find((q) => q.id === id);
            return found ? `(${found.type}) ${found.text}` : undefined;
          })
          .filter((t): t is string => Boolean(t));

  return {
    id: 'id' in paper && paper.id ? String(paper.id) : undefined,
    logoUrl: TANJIM_LOGO_DATA_URI,
    markaz: paper.madrasaName || paper.madrasa || paper.markaz,
    marhala: paper.marhala,
    paraGroup: paper.paraGroup,
    questions,
    tajweedQuestions: tajweedList,
    masalaQuestions: masalaList,
  };
}
