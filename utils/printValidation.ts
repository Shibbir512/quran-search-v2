const FALLBACK_ERROR_MARKERS = [
  'আরবি টেক্সট লোড হয়নি',
  'আরবি টেক্সট লোড হয়নি',
  'লোড হয়নি',
  'লোড হয়নি',
  'লোড করা যায়নি',
  'লোড করা যায়নি',
  'TEXT_NOT_LOADED',
];

const ARABIC_CHAR_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

/**
 * Returns true if the Arabic text is blank, contains a known loader fallback/error
 * string, or has no Arabic characters at all.
 */
export function isMissingOrFallbackArabic(text: string | undefined | null): boolean {
  const cleaned = (text ?? '').trim();
  if (!cleaned) return true;
  if (FALLBACK_ERROR_MARKERS.some((marker) => cleaned.includes(marker))) return true;
  if (!ARABIC_CHAR_REGEX.test(cleaned)) return true;
  return false;
}

export interface PrintableCheckQuestion {
  number?: number;
  surah?: string | number;
  surahNo?: number;
  surahLabel?: string;
  ayat?: string;
  ayahRange?: string;
  text?: string;
  startText?: string;
  endText?: string;
  isTrimmed?: boolean;
}

export interface PrintableCheckPaper {
  id?: string;
  serialNo?: number;
  markaz?: string;
  madrasaName?: string;
  questions?: PrintableCheckQuestion[];
  quranQuestions?: PrintableCheckQuestion[];
}

export interface PaperPrintIssue {
  paperLabel: string;
  questionNumber: number;
  surahRef: string;
  reason: string;
}

export function findPaperPrintIssues(paper: PrintableCheckPaper): PaperPrintIssue[] {
  const issues: PaperPrintIssue[] = [];
  const label = paper.serialNo
    ? `প্রশ্নপত্র #${paper.serialNo}${paper.markaz ? ` (${paper.markaz})` : ''}`
    : paper.madrasaName || paper.markaz || paper.id || 'প্রশ্নপত্র';

  const list = paper.questions ?? paper.quranQuestions ?? [];
  if (list.length === 0) {
    issues.push({
      paperLabel: label,
      questionNumber: 0,
      surahRef: '-',
      reason: 'কোনো কুরআন প্রশ্ন নেই',
    });
    return issues;
  }

  // Validate ALL questions (no slice(0, 3) truncation)
  list.forEach((q, idx) => {
    const qNo = q.number ?? idx + 1;
    const s = q.surahLabel ?? q.surahNo ?? q.surah ?? '?';
    const a = q.ayahRange ?? q.ayat ?? '?';
    const surahRef = `${s}:${a}`;

    if (typeof q.startText === 'string' || typeof q.endText === 'string') {
      const startBad = isMissingOrFallbackArabic(q.startText);
      const endRaw = (q.endText ?? '').trim();
      const hasFallbackInEnd =
        endRaw.length > 0 && FALLBACK_ERROR_MARKERS.some((marker) => endRaw.includes(marker));
      // Allow short/untrimmed ayahs where endText is intentionally empty and isTrimmed !== true
      const endRequiredAndBad =
        q.isTrimmed === true
          ? isMissingOrFallbackArabic(q.endText)
          : endRaw.length > 0 && isMissingOrFallbackArabic(q.endText);

      if (startBad || hasFallbackInEnd || endRequiredAndBad) {
        issues.push({
          paperLabel: label,
          questionNumber: qNo,
          surahRef,
          reason: 'আরবি টেক্সট অনুপস্থিত বা লোড হয়নি',
        });
      }
    } else if (isMissingOrFallbackArabic(q.text)) {
      issues.push({
        paperLabel: label,
        questionNumber: qNo,
        surahRef,
        reason: 'আরবি টেক্সট অনুপস্থিত বা লোড হয়নি',
      });
    }
  });

  return issues;
}

export function validatePapersBeforePrint(papers: PrintableCheckPaper[]): {
  valid: boolean;
  issues: PaperPrintIssue[];
  summaryBn: string;
} {
  const issues: PaperPrintIssue[] = [];
  for (const paper of papers) {
    issues.push(...findPaperPrintIssues(paper));
  }

  if (issues.length === 0) {
    return { valid: true, issues: [], summaryBn: '' };
  }

  const sample = issues
    .slice(0, 5)
    .map((i) => `${i.paperLabel} — প্রশ্ন ${i.questionNumber} (${i.surahRef})`)
    .join(', ');
  const more = issues.length > 5 ? ` এবং আরও ${issues.length - 5}টি` : '';

  return {
    valid: false,
    issues,
    summaryBn: `প্রিন্ট/PDF বাতিল করা হয়েছে: ${issues.length}টি প্রশ্নে আরবি টেক্সট লোড হয়নি বা ফাঁকা আছে — ${sample}${more}। অনুগ্রহ করে আরবি টেক্সট লোড/সংশোধন করে আবার চেষ্টা করুন।`,
  };
}
