import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  List,
  ChevronLeft,
  ChevronRight,
  Loader2,
  AlertCircle,
  Scissors,
  RotateCcw,
  Check,
} from 'lucide-react';
import {
  fetchSurahVerses,
  getCachedSurahVerses,
  type SurahAyahText,
} from '../utils/quranApiService';
import { getSurahByNumber, toBanglaDigits, toEnglishDigits } from '../utils/surahData';
import { smartTrimArabicAyahsWithMeta } from '../utils/arabicTrim';
import type { MushafDataset, MushafPage } from '../utils/mushafTypes';
import {
  ayahRefKey,
  buildDistributedPageLines,
  computeSelectionMetrics,
  formatRangeLabelBn,
  isAyahInRange,
  isSameAyah,
  normalizeSelectionRange,
  type AyahRef,
  type AyahSelectionRange,
  type DistributedMushafLine,
} from '../utils/mushafLayout';

export type MushafViewMode = 'mushaf' | 'list';

export interface MushafApplyPayload {
  page: string;
  surah: string;
  ayat: string;
  text: string;
  fullText: string;
  totalLines: number;
  pagesCovered: number[];
  wasTrimmed: boolean;
  ayahCount: number;
}

interface MushafPageViewerProps {
  mushafDataset: MushafDataset;
  /** Print page number (or online page fallback) to open initially */
  targetPage: number;
  highlightSurah?: number;
  highlightFromAyah?: number;
  highlightToAyah?: number;
  /** Optional explicit initial selection range (overrides highlight props if provided) */
  initialSelection?: AyahSelectionRange | null;
  /** Initial active tab: authentic 15-line Mushaf view or structured list view */
  initialViewMode?: MushafViewMode;
  /** Enable click start/end ayah range selection (defaults true when apply/change callbacks exist) */
  selectable?: boolean;
  /** Default Smart Auto-Trim toggle state */
  defaultUseSmartTrim?: boolean;
  /** Whether to show the bottom Smart Auto-Trim live preview & apply bar */
  showApplyBar?: boolean;
  /** Label for the primary apply button */
  applyButtonLabel?: string;
  /** Triggered when the user clicks apply on the selected range */
  onApplySelection?: (payload: MushafApplyPayload) => void;
  /** Optional listener for live selection updates */
  onSelectionChange?: (range: AyahSelectionRange | null, payload: MushafApplyPayload | null) => void;
  /** Slightly denser padding for split-pane modals */
  compact?: boolean;
  /** Max scroll height for the Mushaf/list canvas */
  canvasMaxHeightClass?: string;
  /** Optional extra control slot in the header */
  extraHeaderAction?: React.ReactNode;
  onClose?: () => void;
}

interface PageAyahBlock {
  key: string;
  surahNumber: number;
  ayahNumber: number;
  startLine: number;
  endLine: number;
  isPartialFromPrev: boolean;
  continuesToNext: boolean;
}

export const MushafPageViewer: React.FC<MushafPageViewerProps> = ({
  mushafDataset,
  targetPage,
  highlightSurah,
  highlightFromAyah,
  highlightToAyah,
  initialSelection,
  initialViewMode = 'mushaf',
  selectable,
  defaultUseSmartTrim = true,
  showApplyBar,
  applyButtonLabel = 'নির্বাচিত অংশ প্রয়োগ করুন',
  onApplySelection,
  onSelectionChange,
  compact = false,
  canvasMaxHeightClass,
  extraHeaderAction,
}) => {
  const isSelectable = selectable ?? Boolean(onApplySelection || onSelectionChange);
  const renderApplyBar = showApplyBar ?? Boolean(onApplySelection);

  const [viewMode, setViewMode] = useState<MushafViewMode>(initialViewMode);
  const [navPrintPage, setNavPrintPage] = useState<number | null>(null);
  const [jumpInput, setJumpInput] = useState('');
  const [surahTexts, setSurahTexts] = useState<Record<number, SurahAyahText[]>>({});
  const [loading, setLoading] = useState(false);
  const [rangeLoading, setRangeLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  // Two-click start/end range selection state
  const derivedInitialRange: AyahSelectionRange | null = useMemo(() => {
    if (initialSelection) return normalizeSelectionRange(initialSelection.start, initialSelection.end);
    if (
      highlightSurah &&
      highlightFromAyah !== undefined &&
      highlightToAyah !== undefined &&
      Number.isFinite(highlightFromAyah) &&
      Number.isFinite(highlightToAyah)
    ) {
      return normalizeSelectionRange(
        { surah: highlightSurah, ayah: highlightFromAyah },
        { surah: highlightSurah, ayah: highlightToAyah }
      );
    }
    return null;
  }, [initialSelection, highlightSurah, highlightFromAyah, highlightToAyah]);

  const [selectionRange, setSelectionRange] = useState<AyahSelectionRange | null>(derivedInitialRange);
  const [anchorAyah, setAnchorAyah] = useState<AyahRef | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [useSmartTrim, setUseSmartTrim] = useState<boolean>(defaultUseSmartTrim);

  // Keep page & selection synchronized when parent switches question / target reference
  const syncKey = `${targetPage}|${highlightSurah ?? ''}|${highlightFromAyah ?? ''}|${highlightToAyah ?? ''}|${initialSelection ? `${initialSelection.start.surah}:${initialSelection.start.ayah}-${initialSelection.end.surah}:${initialSelection.end.ayah}` : ''}`;

  useEffect(() => {
    setNavPrintPage(null);
    setSelectionRange(derivedInitialRange);
    setAnchorAyah(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey]);

  // Resolve exact Mushaf page from the active 15-line dataset
  const resolvedPage: MushafPage | undefined = useMemo(() => {
    const pages = mushafDataset.pages;
    if (pages.length === 0) return undefined;

    const lookupPage = navPrintPage ?? targetPage;
    if (Number.isFinite(lookupPage) && lookupPage > 0) {
      const byPrint = pages.find((p) => p.print_page === lookupPage);
      if (byPrint) return byPrint;
      const byOnline = pages.find((p) => p.page_number === lookupPage);
      if (byOnline) return byOnline;
    }

    const fallbackRef = selectionRange?.start ?? (highlightSurah && highlightFromAyah ? { surah: highlightSurah, ayah: highlightFromAyah } : null);
    if (fallbackRef) {
      const byVerse = pages.find((p) =>
        p.lines.some(
          (l) =>
            l.line_type === 'text' &&
            l.segments.some(
              (s) => s.surah_number === fallbackRef.surah && s.ayah_number === fallbackRef.ayah
            )
        )
      );
      if (byVerse) return byVerse;
    }

    return pages[0];
  }, [mushafDataset.pages, navPrintPage, targetPage, selectionRange, highlightSurah, highlightFromAyah]);

  // Collect ordered ayah blocks & unique surahs present on this exact page
  const { ayahBlocks, uniqueSurahs } = useMemo(() => {
    if (!resolvedPage) {
      return {
        ayahBlocks: [] as PageAyahBlock[],
        uniqueSurahs: [] as number[],
      };
    }

    const blockMap = new Map<string, PageAyahBlock>();
    const orderedKeys: string[] = [];
    const surahSet = new Set<number>();

    for (const line of resolvedPage.lines) {
      if (line.line_type !== 'text') continue;

      for (const seg of line.segments) {
        const key = `${seg.surah_number}:${seg.ayah_number}`;
        surahSet.add(seg.surah_number);

        const existing = blockMap.get(key);
        if (!existing) {
          blockMap.set(key, {
            key,
            surahNumber: seg.surah_number,
            ayahNumber: seg.ayah_number,
            startLine: line.line_number,
            endLine: line.line_number,
            isPartialFromPrev: seg.is_ayah_start === false,
            continuesToNext: seg.is_ayah_end === false,
          });
          orderedKeys.push(key);
        } else {
          existing.endLine = Math.max(existing.endLine, line.line_number);
          if (seg.is_ayah_end === true) existing.continuesToNext = false;
          if (seg.is_ayah_end === false) existing.continuesToNext = true;
        }
      }
    }

    return {
      ayahBlocks: orderedKeys.map((k) => blockMap.get(k)!),
      uniqueSurahs: Array.from(surahSet),
    };
  }, [resolvedPage]);

  const pageSurahKey = uniqueSurahs.join(',');

  // Fetch Indo-Pak Arabic text for all surahs appearing on this page
  useEffect(() => {
    const surahNums = pageSurahKey
      ? pageSurahKey.split(',').map((s) => Number(s)).filter((n) => Number.isFinite(n) && n > 0)
      : [];
    if (surahNums.length === 0) {
      setLoading(false);
      return;
    }

    let active = true;
    const immediate: Record<number, SurahAyahText[]> = {};
    const missing: number[] = [];

    for (const sNum of surahNums) {
      const cached = getCachedSurahVerses(sNum);
      if (cached && cached.length > 0) {
        immediate[sNum] = cached;
      } else {
        missing.push(sNum);
      }
    }

    if (Object.keys(immediate).length > 0) {
      setSurahTexts((prev) => ({ ...prev, ...immediate }));
    }

    if (missing.length === 0) {
      setLoading(false);
      setErrorMsg(null);
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    Promise.all(
      missing.map(async (sNum) => {
        const verses = await fetchSurahVerses(sNum);
        return [sNum, verses] as const;
      })
    )
      .then((entries) => {
        if (!active) return;
        setSurahTexts((prev) => {
          const next = { ...prev };
          for (const [sNum, verses] of entries) {
            next[sNum] = verses;
          }
          return next;
        });
      })
      .catch((err: unknown) => {
        if (!active) return;
        setErrorMsg(
          err instanceof Error ? err.message : 'কুরআনের এই পৃষ্ঠার আরবি টেক্সট লোড করা যায়নি।'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [pageSurahKey, retryToken]);

  // Compute exact cross-page selection metrics & combined text
  const selectionMetrics = useMemo(() => {
    if (!selectionRange) return null;
    return computeSelectionMetrics(mushafDataset, selectionRange, surahTexts, getCachedSurahVerses);
  }, [mushafDataset, selectionRange, surahTexts]);

  const missingRangeSurahKey = selectionMetrics?.missingSurahs.join(',') ?? '';

  // Auto-prefetch any surahs inside a cross-page selection that haven't been loaded yet
  useEffect(() => {
    if (!missingRangeSurahKey) {
      setRangeLoading(false);
      return;
    }
    const nums = missingRangeSurahKey
      .split(',')
      .map((s) => Number(s))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (nums.length === 0) return;

    let active = true;
    setRangeLoading(true);
    Promise.all(
      nums.map(async (sNum) => [sNum, await fetchSurahVerses(sNum)] as const)
    )
      .then((entries) => {
        if (!active) return;
        setSurahTexts((prev) => {
          const next = { ...prev };
          for (const [sNum, verses] of entries) {
            next[sNum] = verses;
          }
          return next;
        });
      })
      .catch(() => {
        // Keep main error surface unobtrusive if only a background prefetch failed
      })
      .finally(() => {
        if (active) setRangeLoading(false);
      });

    return () => {
      active = false;
    };
  }, [missingRangeSurahKey]);

  const trimResult = useMemo(() => {
    const raw = selectionMetrics?.fullText ?? '';
    if (!raw) return { text: '', wasTrimmed: false, openingPhrase: '', closingPhrase: '', totalWords: 0 };
    return smartTrimArabicAyahsWithMeta(raw);
  }, [selectionMetrics?.fullText]);

  const applyPayload: MushafApplyPayload | null = useMemo(() => {
    if (!selectionMetrics || !selectionMetrics.fullText) return null;
    return {
      page: selectionMetrics.pageStr || String(resolvedPage?.print_page ?? resolvedPage?.page_number ?? targetPage),
      surah: selectionMetrics.surahStr,
      ayat: selectionMetrics.ayatStr,
      text: useSmartTrim ? trimResult.text : selectionMetrics.fullText,
      fullText: selectionMetrics.fullText,
      totalLines: selectionMetrics.totalLines,
      pagesCovered: selectionMetrics.pagesCovered,
      wasTrimmed: useSmartTrim && trimResult.wasTrimmed,
      ayahCount: selectionMetrics.ayahCount,
    };
  }, [selectionMetrics, useSmartTrim, trimResult, resolvedPage, targetPage]);

  // Notify parent when selection or trim changes
  useEffect(() => {
    if (!onSelectionChange) return;
    onSelectionChange(selectionRange, applyPayload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionRange, applyPayload?.text, applyPayload?.surah, applyPayload?.ayat, applyPayload?.page]);

  // Build authentic 15-line distributed lines for current page
  const distributedLines: DistributedMushafLine[] = useMemo(() => {
    if (!resolvedPage) return [];
    return buildDistributedPageLines(mushafDataset, resolvedPage, surahTexts, getCachedSurahVerses);
  }, [mushafDataset, resolvedPage, surahTexts]);

  // Collapse consecutive surah_header lines so a multi-line ornamental banner displays cleanly once
  const groupedMushafRows = useMemo(() => {
    type Row =
      | { kind: 'surah_banner'; startLine: number; endLine: number; surahNumber?: number }
      | { kind: 'bismillah'; lineNumber: number }
      | { kind: 'text'; line: DistributedMushafLine };

    const rows: Row[] = [];
    for (const line of distributedLines) {
      if (line.lineType === 'surah_header') {
        const last = rows[rows.length - 1];
        if (last && last.kind === 'surah_banner' && last.surahNumber === line.surahHeaderNumber) {
          last.endLine = line.lineNumber;
        } else {
          rows.push({
            kind: 'surah_banner',
            startLine: line.lineNumber,
            endLine: line.lineNumber,
            surahNumber: line.surahHeaderNumber,
          });
        }
      } else if (line.lineType === 'bismillah') {
        rows.push({ kind: 'bismillah', lineNumber: line.lineNumber });
      } else {
        rows.push({ kind: 'text', line });
      }
    }
    return rows;
  }, [distributedLines]);

  const currentPrintPage = resolvedPage
    ? (resolvedPage.print_page ?? resolvedPage.page_number)
    : targetPage;

  useEffect(() => {
    setJumpInput(currentPrintPage > 0 ? String(currentPrintPage) : '');
  }, [currentPrintPage]);

  const { minPrintPage, maxPrintPage } = useMemo(() => {
    if (mushafDataset.pages.length === 0) return { minPrintPage: 2, maxPrintPage: 611 };
    let min = Infinity;
    let max = -Infinity;
    for (const p of mushafDataset.pages) {
      const pp = p.print_page ?? p.page_number;
      if (pp < min) min = pp;
      if (pp > max) max = pp;
    }
    return { minPrintPage: min, maxPrintPage: max };
  }, [mushafDataset.pages]);

  const surahNamesLabel = useMemo(
    () =>
      uniqueSurahs
        .map((s) => getSurahByNumber(s)?.nameBn || `সূরা ${toBanglaDigits(s)}`)
        .join(' · '),
    [uniqueSurahs]
  );

  const getAyahArabic = (surahNum: number, ayahNum: number): string | null => {
    const list = surahTexts[surahNum] ?? getCachedSurahVerses(surahNum);
    if (!list) return null;
    return list.find((a) => a.ayah === ayahNum)?.arabic ?? null;
  };

  // Two-click start/end range click handler
  const handleAyahClick = (surah: number, ayah: number) => {
    if (!isSelectable) return;
    const clicked: AyahRef = { surah, ayah };

    if (!anchorAyah) {
      // First click: immediately highlight this ayah and prompt for optional end ayah
      setAnchorAyah(clicked);
      setSelectionRange({ start: clicked, end: clicked });
    } else if (isSameAyah(anchorAyah, clicked)) {
      // Clicking the same ayah confirms a single-ayah selection
      setSelectionRange({ start: clicked, end: clicked });
      setAnchorAyah(null);
    } else {
      // Second click: complete the full start..end range (even across pages!)
      setSelectionRange(normalizeSelectionRange(anchorAyah, clicked));
      setAnchorAyah(null);
    }
  };

  const handleResetSelection = () => {
    setAnchorAyah(null);
    setSelectionRange(null);
  };

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseInt(toEnglishDigits(jumpInput).trim(), 10);
    if (!Number.isFinite(num)) return;
    const clamped = Math.min(maxPrintPage, Math.max(minPrintPage, num));
    setNavPrintPage(clamped);
  };

  const getSurahNameBn = (num: number) => getSurahByNumber(num)?.nameBn || `সূরা ${toBanglaDigits(num)}`;

  if (!resolvedPage) {
    return (
      <div className="h-full min-h-[260px] flex flex-col items-center justify-center p-6 rounded-xl border border-slate-200 bg-slate-50 text-center space-y-2">
        <AlertCircle className="w-6 h-6 text-amber-600" />
        <p className="text-sm font-semibold text-slate-800">
          পৃষ্ঠা {toBanglaDigits(targetPage || '?')} পাওয়া যায়নি
        </p>
        <p className="text-xs text-slate-500">
          সঠিক মুদ্রিত পৃষ্ঠা নম্বর ({toBanglaDigits(minPrintPage)}–{toBanglaDigits(maxPrintPage)}) অথবা সূরা ও আয়াত নম্বর লিখুন।
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white flex flex-col overflow-hidden h-full">
      {/* Header: Surah title, unboxed page metadata, page navigation */}
      <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs sm:text-sm font-bold text-slate-900">
            <BookOpen className="w-4 h-4 text-teal-700 flex-shrink-0" />
            <span className="truncate">{surahNamesLabel || '১৫-লাইন ইন্দোপাক মুসহাফ'}</span>
          </div>
          <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
            পারা {toBanglaDigits(resolvedPage.juz_number)} · মুদ্রিত পৃষ্ঠা{' '}
            <strong className="text-slate-800">{toBanglaDigits(currentPrintPage)}</strong>
          </p>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {extraHeaderAction}
          <form onSubmit={handleJumpSubmit} className="inline-flex items-center gap-1">
            <button
              type="button"
              disabled={currentPrintPage <= minPrintPage}
              onClick={() => setNavPrintPage(currentPrintPage - 1)}
              className="inline-flex items-center gap-0.5 px-2 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
              title="আগের পৃষ্ঠা"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">আগের</span>
            </button>
            <input
              type="text"
              inputMode="numeric"
              value={jumpInput}
              onChange={(e) => setJumpInput(e.target.value)}
              aria-label="পৃষ্ঠা নম্বর"
              title="পৃষ্ঠা নম্বরে যেতে Enter চাপুন"
              className="w-12 px-1.5 py-1.5 text-xs text-center border border-slate-300 rounded-lg bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            <button
              type="button"
              disabled={currentPrintPage >= maxPrintPage}
              onClick={() => setNavPrintPage(currentPrintPage + 1)}
              className="inline-flex items-center gap-0.5 px-2 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
              title="পরের পৃষ্ঠা"
            >
              <span className="hidden sm:inline">পরের</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      </div>

      {/* View Mode Tabs + Selection Status Bar */}
      <div className="px-3.5 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="মুসহাফ দেখার ধরন"
          className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'mushaf'}
            onClick={() => setViewMode('mushaf')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              viewMode === 'mushaf'
                ? 'bg-white text-teal-800 border border-slate-200/80'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>১৫-লাইন মুসহাফ</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'list'}
            onClick={() => setViewMode('list')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              viewMode === 'list'
                ? 'bg-white text-teal-800 border border-slate-200/80'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            <span>আয়াত তালিকা</span>
          </button>
        </div>

        {isSelectable && (
          <div className="flex items-center gap-2.5 text-xs text-slate-600 tabular-nums min-w-0">
            {anchorAyah ? (
              <span className="text-amber-800 font-medium truncate">
                শুরু: {getSurahNameBn(anchorAyah.surah)} ({toBanglaDigits(anchorAyah.ayah)}) — শেষ আয়াতে ক্লিক করুন
              </span>
            ) : selectionRange && selectionMetrics ? (
              <span className="truncate">
                নির্বাচিত:{' '}
                <strong className="text-teal-800">
                  {formatRangeLabelBn(selectionRange, getSurahNameBn, toBanglaDigits)}
                </strong>
                {selectionMetrics.totalLines > 0 && (
                  <>
                    {' '}· মোট {toBanglaDigits(selectionMetrics.totalLines)} লাইন
                  </>
                )}
                {selectionMetrics.pagesCovered.length > 1 && (
                  <>
                    {' '}· পৃষ্ঠা {toBanglaDigits(selectionMetrics.startPrintPage)}–{toBanglaDigits(selectionMetrics.endPrintPage)}
                  </>
                )}
              </span>
            ) : (
              <span className="text-slate-500">যেকোনো আয়াতে ক্লিক করে শুরু নির্বাচন করুন</span>
            )}

            {(selectionRange || anchorAyah) && (
              <button
                type="button"
                onClick={handleResetSelection}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800 font-medium whitespace-nowrap flex-shrink-0"
                title="নির্বাচন বাতিল করুন"
              >
                <RotateCcw className="w-3 h-3" />
                <span>রিসেট</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Main Content Area: Tab 1 (Authentic 15-Line Mushaf) or Tab 2 (Ayah List) */}
      <div
        className={`flex-1 overflow-y-auto ${
          compact ? 'p-2.5 sm:p-3' : 'p-3 sm:p-4'
        } ${viewMode === 'mushaf' ? 'bg-[#f4f1ea]' : 'bg-white'} ${
          canvasMaxHeightClass ?? (compact ? 'max-h-[52vh]' : 'max-h-[58vh]')
        }`}
      >
        {errorMsg && (
          <div className="mb-3 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-2">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setRetryToken((t) => t + 1)}
              className="font-semibold underline underline-offset-2 whitespace-nowrap"
            >
              আবার চেষ্টা করুন
            </button>
          </div>
        )}

        {loading && uniqueSurahs.some((s) => !surahTexts[s] && !getCachedSurahVerses(s)) ? (
          <div className="flex flex-col items-center justify-center py-12 text-xs text-slate-600 gap-2">
            <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
            <span>১৫-লাইন ইন্দোপাক পৃষ্ঠা লোড হচ্ছে...</span>
          </div>
        ) : viewMode === 'mushaf' ? (
          /* Authentic 15-Line Indo-Pak Mushaf Page Canvas */
          <div className="mx-auto max-w-2xl bg-[#fffdf7] border border-amber-200/90 rounded-lg overflow-hidden">
            {/* Subtle Mushaf Running Header */}
            <div className="px-4 py-1.5 border-b border-amber-200/70 bg-amber-50/50 flex items-center justify-between text-[11px] text-amber-900/80 tabular-nums">
              <span>{surahNamesLabel}</span>
              <span>পৃষ্ঠা {toBanglaDigits(currentPrintPage)} · পারা {toBanglaDigits(resolvedPage.juz_number)}</span>
            </div>

            {/* Physical 15 Lines */}
            <div className="divide-y divide-amber-100/90" dir="rtl">
              {groupedMushafRows.map((row) => {
                if (row.kind === 'surah_banner') {
                  const sInfo = row.surahNumber ? getSurahByNumber(row.surahNumber) : undefined;
                  const rowSpanLabel =
                    row.startLine === row.endLine
                      ? toBanglaDigits(row.startLine)
                      : `${toBanglaDigits(row.startLine)}–${toBanglaDigits(row.endLine)}`;
                  return (
                    <div
                      key={`banner-${row.startLine}`}
                      className="flex items-stretch bg-amber-50/60"
                    >
                      <div
                        dir="ltr"
                        className="w-9 flex-shrink-0 border-l border-amber-200/70 flex items-center justify-center text-[10px] text-amber-800/70 tabular-nums select-none"
                      >
                        {rowSpanLabel}
                      </div>
                      <div className="flex-1 py-2.5 px-3 flex flex-col items-center justify-center border-y border-amber-200/50">
                        {sInfo ? (
                          <div className="flex items-baseline justify-center gap-2.5 flex-wrap">
                            <span
                              className="font-arabic text-lg sm:text-xl text-amber-950 font-semibold leading-snug"
                              style={{ letterSpacing: 0 }}
                            >
                              سُوْرَةُ {sInfo.nameAr}
                            </span>
                            <span dir="ltr" className="text-[11px] font-medium text-amber-900/80">
                              ({sInfo.nameBn})
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs font-semibold text-amber-900">সূরার শিরোনাম</span>
                        )}
                      </div>
                    </div>
                  );
                }

                if (row.kind === 'bismillah') {
                  return (
                    <div key={`bism-${row.lineNumber}`} className="flex items-stretch min-h-[44px]">
                      <div
                        dir="ltr"
                        className="w-9 flex-shrink-0 border-l border-amber-200/70 flex items-center justify-center text-[10px] text-amber-800/70 tabular-nums select-none"
                      >
                        {toBanglaDigits(row.lineNumber)}
                      </div>
                      <div className="flex-1 flex items-center justify-center px-3 py-1.5">
                        <span
                          className="font-arabic text-xl sm:text-2xl text-slate-900 text-center leading-normal"
                          style={{ letterSpacing: 0 }}
                        >
                          بِسْمِ اللّٰهِ الرَّحْمٰنِ الرَّحِيْمِ
                        </span>
                      </div>
                    </div>
                  );
                }

                const { line } = row;
                return (
                  <div
                    key={`line-${line.lineNumber}`}
                    className="flex items-stretch min-h-[46px] hover:bg-amber-50/30 transition-colors"
                  >
                    {/* Right margin line number (1..15) */}
                    <div
                      dir="ltr"
                      className="w-9 flex-shrink-0 border-l border-amber-200/70 flex items-center justify-center text-[10px] text-amber-800/75 tabular-nums select-none bg-amber-50/25"
                      title={`লাইন ${toBanglaDigits(line.lineNumber)}`}
                    >
                      {toBanglaDigits(line.lineNumber)}
                    </div>

                    {/* Flowing Arabic Line */}
                    <div className="flex-1 px-3 py-1.5 flex items-center justify-start flex-wrap gap-x-1.5 gap-y-0.5 text-right">
                      {line.segments.length === 0 ? (
                        <span className="text-xs text-slate-300">—</span>
                      ) : (
                        line.segments.map((seg) => {
                          const ref: AyahRef = { surah: seg.surah, ayah: seg.ayah };
                          const key = ayahRefKey(ref);
                          const selected = isAyahInRange(ref, selectionRange);
                          const isAnchor = isSameAyah(anchorAyah, ref);
                          const isHovered = hoveredKey === key;

                          return (
                            <span
                              key={seg.key}
                              role={isSelectable ? 'button' : undefined}
                              tabIndex={isSelectable ? 0 : undefined}
                              onClick={() => handleAyahClick(seg.surah, seg.ayah)}
                              onKeyDown={(e) => {
                                if (isSelectable && (e.key === 'Enter' || e.key === ' ')) {
                                  e.preventDefault();
                                  handleAyahClick(seg.surah, seg.ayah);
                                }
                              }}
                              onMouseEnter={() => isSelectable && setHoveredKey(key)}
                              onMouseLeave={() => isSelectable && setHoveredKey((curr) => (curr === key ? null : curr))}
                              title={`${getSurahNameBn(seg.surah)} · আয়াত ${toBanglaDigits(seg.ayah)} · লাইন ${toBanglaDigits(seg.lineNumber)}${isSelectable ? ' (ক্লিক করে নির্বাচন করুন)' : ''}`}
                              className={`font-arabic ${
                                compact ? 'text-[18px] sm:text-[20px]' : 'text-[20px] sm:text-[22px]'
                              } leading-[2.05] rounded px-1 transition-colors inline ${
                                isSelectable ? 'cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600' : ''
                              } ${
                                isAnchor
                                  ? 'bg-amber-200/80 text-slate-950 ring-1 ring-amber-500/70'
                                  : selected
                                    ? 'bg-teal-100/90 text-teal-950'
                                    : isHovered
                                      ? 'bg-amber-100/80 text-slate-950'
                                      : 'text-slate-900'
                              }`}
                              style={{ letterSpacing: 0 }}
                            >
                              {!seg.isAyahStart && seg.isFirstOnPage && (
                                <span className="text-amber-700/80 text-sm ml-0.5 select-none">…</span>
                              )}
                              {seg.isLoaded ? seg.text || (seg.isAyahEnd ? '' : '…') : '...'}
                              {seg.isAyahEnd && (
                                <span
                                  className={`mx-1 text-[0.78em] inline-block select-none ${
                                    selected ? 'text-teal-800 font-bold' : 'text-amber-800'
                                  }`}
                                >
                                  ۝{toBanglaDigits(seg.ayah)}
                                </span>
                              )}
                              {!seg.isAyahEnd && seg.isLastOnPage && (
                                <span className="text-amber-700/80 text-sm mr-0.5 select-none">…</span>
                              )}
                            </span>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {distributedLines.length === 0 && (
              <p className="text-center text-xs text-slate-500 py-8">
                এই পৃষ্ঠার লাইন-লেভেল ম্যাপিং পাওয়া যায়নি।
              </p>
            )}
          </div>
        ) : (
          /* Tab 2: Structured Ayah List synced with the same range selection */
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
            {ayahBlocks.map((block, idx) => {
              const prevBlock = idx > 0 ? ayahBlocks[idx - 1] : null;
              const showSurahHeader = !prevBlock || prevBlock.surahNumber !== block.surahNumber;
              const ref: AyahRef = { surah: block.surahNumber, ayah: block.ayahNumber };
              const selected = isAyahInRange(ref, selectionRange);
              const isAnchor = isSameAyah(anchorAyah, ref);
              const arabic = getAyahArabic(block.surahNumber, block.ayahNumber);
              const lineLabel =
                block.startLine === block.endLine
                  ? `লাইন ${toBanglaDigits(block.startLine)}`
                  : `লাইন ${toBanglaDigits(block.startLine)}–${toBanglaDigits(block.endLine)}`;

              return (
                <div key={block.key}>
                  {showSurahHeader && (
                    <div className="px-4 py-2 bg-slate-50 border-b border-slate-100 text-xs font-semibold text-slate-700">
                      {getSurahNameBn(block.surahNumber)} ({toBanglaDigits(block.surahNumber)})
                    </div>
                  )}

                  <div
                    role={isSelectable ? 'button' : undefined}
                    tabIndex={isSelectable ? 0 : undefined}
                    onClick={() => handleAyahClick(block.surahNumber, block.ayahNumber)}
                    onKeyDown={(e) => {
                      if (isSelectable && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        handleAyahClick(block.surahNumber, block.ayahNumber);
                      }
                    }}
                    className={`px-4 py-3 transition-colors ${
                      isSelectable ? 'cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-600' : ''
                    } ${
                      isAnchor
                        ? 'bg-amber-50 hover:bg-amber-100/70'
                        : selected
                          ? 'bg-teal-50/80 hover:bg-teal-50'
                          : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 mb-1 tabular-nums">
                      <span className={selected ? 'font-semibold text-teal-800' : 'text-slate-700 font-medium'}>
                        আয়াত {toBanglaDigits(block.ayahNumber)}
                        {isAnchor && <span className="ml-2 text-amber-800">· শুরু নির্বাচিত</span>}
                        {!isAnchor && selected && isSameAyah(selectionRange?.start ?? null, ref) && (
                          <span className="ml-2 text-teal-700">· শুরু</span>
                        )}
                        {!isAnchor &&
                          selected &&
                          !isSameAyah(selectionRange?.start ?? null, ref) &&
                          isSameAyah(selectionRange?.end ?? null, ref) && (
                            <span className="ml-2 text-teal-700">· শেষ</span>
                          )}
                      </span>
                      <span className="text-slate-500">
                        {block.isPartialFromPrev && 'আগের পৃষ্ঠা থেকে চলমান · '}
                        {block.continuesToNext && 'পরের পৃষ্ঠায় চলমান · '}
                        {lineLabel}
                      </span>
                    </div>
                    <p
                      dir="rtl"
                      className="font-arabic text-xl sm:text-2xl leading-[2.1] text-slate-900 text-right"
                      style={{ letterSpacing: 0 }}
                    >
                      {arabic ?? 'লোড হচ্ছে...'}
                    </p>
                  </div>
                </div>
              );
            })}

            {ayahBlocks.length === 0 && (
              <p className="text-center text-xs text-slate-500 py-8">
                এই পৃষ্ঠায় কোনো আয়াত পাওয়া যায়নি।
              </p>
            )}
          </div>
        )}
      </div>

      {/* Smart Auto-Trim Live Preview & Apply Footer */}
      {renderApplyBar && (
        <div className="border-t border-slate-200 bg-slate-50 px-3.5 py-3 space-y-2.5">
          {selectionRange && selectionMetrics ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="inline-flex items-center gap-1.5 text-slate-800 font-medium cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={useSmartTrim}
                    onChange={(e) => setUseSmartTrim(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <Scissors className="w-3.5 h-3.5 text-teal-700" />
                  <span>স্মার্ট সংক্ষিপ্ত (শুরু ... শেষ)</span>
                </label>

                <span className="text-slate-500 tabular-nums">
                  {rangeLoading
                    ? 'নির্বাচিত আয়াতের টেক্সট লোড হচ্ছে...'
                    : useSmartTrim
                      ? trimResult.wasTrimmed
                        ? `মাঝের অংশ বাদ (${toBanglaDigits(selectionMetrics.ayahCount)} আয়াত)`
                        : 'ছোট টেক্সট — সম্পূর্ণ রাখা হবে'
                      : `সম্পূর্ণ টেক্সট (${toBanglaDigits(selectionMetrics.ayahCount)} আয়াত)`}
                </span>
              </div>

              {!rangeLoading && applyPayload && (
                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 max-h-24 overflow-y-auto">
                  <p
                    dir="rtl"
                    className="font-arabic text-base sm:text-lg leading-[1.95] text-slate-900 text-right"
                    style={{ letterSpacing: 0 }}
                  >
                    {applyPayload.text}
                  </p>
                </div>
              )}

              {onApplySelection && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-slate-500 tabular-nums truncate">
                    সূরা {toBanglaDigits(applyPayload?.surah || '')} · আয়াত{' '}
                    {toBanglaDigits(applyPayload?.ayat || '')} · পৃষ্ঠা{' '}
                    {toBanglaDigits(applyPayload?.page || '')}
                    {selectionMetrics.totalLines > 0 && (
                      <> · {toBanglaDigits(selectionMetrics.totalLines)} লাইন</>
                    )}
                  </span>

                  <button
                    type="button"
                    disabled={!applyPayload || rangeLoading}
                    onClick={() => applyPayload && onApplySelection(applyPayload)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white rounded-lg transition-colors whitespace-nowrap flex-shrink-0"
                  >
                    <Check className="w-4 h-4" />
                    <span>{applyButtonLabel}</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <p className="text-xs text-slate-500 text-center py-1">
              উপরের মুসহাফ পৃষ্ঠা বা আয়াত তালিকা থেকে শুরুর ও শেষের আয়াতে ক্লিক করে নির্বাচন করুন।
            </p>
          )}
        </div>
      )}
    </div>
  );
};

export default MushafPageViewer;
