import type { PrintablePaperLike } from '../components/PaperSheetContent';
import type { PaperInput } from './questionService';
import type { QuestionItem, QuestionPaperProps } from '../src/components/QuestionPaperPrintView';
import { tajweedQuestions as bankTajweed, duaMasalaQuestions as bankDuaMasala } from './questionData';
import { dedupeRepeatedArabicPrefix } from './arabicTrim';

const DEFAULT_TANJIM_LOGO_URL = `${(typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/'}tanjim-logo.png`;

function parseAsciiInt(raw: string | number | undefined, fallback = 0): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback;
  if (!raw) return fallback;
  const ascii = raw
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
    .trim();
  const n = parseInt(ascii, 10);
  return Number.isFinite(n) ? n : fallback;
}

function splitStartEnd(rawText: string): { startText: string; endText: string } {
  const cleaned = (rawText || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return { startText: '', endText: '' };
  const parts = cleaned.split(/\s*(?:\.{3,}|…|-{3,})\s*/);
  if (parts.length >= 2) {
    return {
      startText: dedupeRepeatedArabicPrefix(parts[0].trim()),
      endText: parts.slice(1).join(' ').trim(),
    };
  }
  const deduped = dedupeRepeatedArabicPrefix(cleaned);
  const words = deduped.split(' ');
  const mid = Math.ceil(words.length / 2);
  return {
    startText: words.slice(0, mid).join(' '),
    endText: words.slice(mid).join(' '),
  };
}

/**
 * Adapts the app's SavedQuestionPaper / PaperInput record into the exact
 * QuestionPaperProps shape expected by the pre-cut A5 Landscape print template.
 */
export function toQuestionPaperProps(
  paper: PrintablePaperLike | PaperInput
): QuestionPaperProps {
  const questions: QuestionItem[] = (paper.quranQuestions || []).slice(0, 3).map((q, idx) => {
    const { startText, endText } = splitStartEnd(q.text);
    return {
      number: idx + 1,
      surahNo: parseAsciiInt(q.surah, 0),
      ayahRange: q.ayat,
      pageNo: parseAsciiInt(q.page, 0),
      startText,
      endText,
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
    logoUrl: DEFAULT_TANJIM_LOGO_URL,
    markaz: paper.madrasaName || paper.madrasa || paper.markaz,
    marhala: paper.marhala,
    paraGroup: paper.paraGroup,
    questions,
    tajweedQuestions: tajweedList,
    masalaQuestions: masalaList,
  };
}
