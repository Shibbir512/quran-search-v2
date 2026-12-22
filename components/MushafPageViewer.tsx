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
  X,
} from 'lucide-react';
import {
  fetchSurahVerses,
  getCachedSurahVerses,
  type SurahAyahText,
} from '../utils/quranApiService';
import { getSurahByNumber, surahList, toBanglaDigits, toEnglishDigits } from '../utils/surahData';
import { smartTrimArabicAyahsWithMeta } from '../utils/arabicTrim';
import type { MushafDataset, MushafPage } from '../utils/mushafTypes';
import {
  buildDistributedPageLines,
  compareAyahRefs,
  computeSelectionMetrics,
  computeWordSelectionMetrics,
  findSurahStartPrintPage,
  formatRangeLabelBn,
  isAyahInRange,
  isSameAyah,
  isSameWordRef,
  isWordInRange,
  normalizeSelectionRange,
  normalizeWordRange,
  splitAyahWords,
  wordRefKey,
  type AyahRef,
  type AyahSelectionRange,
  type AyahWordRef,
  type DistributedMushafLine,
  type WordSelectionRange,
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

  const toFullAyahWordRange = (ref: AyahRef): WordSelectionRange => ({
    start: { surah: ref.surah, ayah: ref.ayah, wordIndex: 0 },
    end: { surah: ref.surah, ayah: ref.ayah, wordIndex: 9999 },
  });

  const [activeSlot, setActiveSlot] = useState<'start' | 'end'>('start');
  const [startSelection, setStartSelection] = useState<WordSelectionRange | null>(() =>
    derivedInitialRange ? toFullAyahWordRange(derivedInitialRange.start) : null
  );
  const [endSelection, setEndSelection] = useState<WordSelectionRange | null>(() =>
    derivedInitialRange && !isSameAyah(derivedInitialRange.start, derivedInitialRange.end)
      ? toFullAyahWordRange(derivedInitialRange.end)
      : null
  );
  const [anchor, setAnchor] = useState<{ ref: AyahWordRef; fullAyah: boolean } | null>(null);
  const [useSmartTrim, setUseSmartTrim] = useState<boolean>(defaultUseSmartTrim);

  // Keep page & selection synchronized when parent switches question / target reference
  const syncKey = `${targetPage}|${highlightSurah ?? ''}|${highlightFromAyah ?? ''}|${highlightToAyah ?? ''}|${initialSelection ? `${initialSelection.start.surah}:${initialSelection.start.ayah}-${initialSelection.end.surah}:${initialSelection.end.ayah}` : ''}`;

  useEffect(() => {
    setNavPrintPage(null);
    if (derivedInitialRange) {
      setStartSelection(toFullAyahWordRange(derivedInitialRange.start));
      setEndSelection(
        !isSameAyah(derivedInitialRange.start, derivedInitialRange.end)
          ? toFullAyahWordRange(derivedInitialRange.end)
          : null
      );
    } else {
      setStartSelection(null);
      setEndSelection(null);
    }
    setActiveSlot('start');
    setAnchor(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey]);

  // Combined ayah-level spanning range from earliest picked point to latest picked point
  const selectionRange: AyahSelectionRange | null = useMemo(() => {
    const refs: AyahRef[] = [];
    if (startSelection) {
      refs.push(
        { surah: startSelection.start.surah, ayah: startSelection.start.ayah },
        { surah: startSelection.end.surah, ayah: startSelection.end.ayah }
      );
    }
    if (endSelection) {
      refs.push(
        { surah: endSelection.start.surah, ayah: endSelection.start.ayah },
        { surah: endSelection.end.surah, ayah: endSelection.end.ayah }
      );
    }
    if (refs.length === 0) return null;
    let minRef = refs[0];
    let maxRef = refs[0];
    for (let i = 1; i < refs.length; i++) {
      if (compareAyahRefs(refs[i], minRef) < 0) minRef = refs[i];
      if (compareAyahRefs(refs[i], maxRef) > 0) maxRef = refs[i];
    }
    return { start: minRef, end: maxRef };
  }, [startSelection, endSelection]);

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

  // Compute exact metrics & Arabic slices for opening slot, closing slot, and full spanning range
  const startMetrics = useMemo(() => {
    if (!startSelection) return null;
    return computeWordSelectionMetrics(mushafDataset, startSelection, surahTexts, getCachedSurahVerses);
  }, [mushafDataset, startSelection, surahTexts]);

  const endMetrics = useMemo(() => {
    if (!endSelection) return null;
    return computeWordSelectionMetrics(mushafDataset, endSelection, surahTexts, getCachedSurahVerses);
  }, [mushafDataset, endSelection, surahTexts]);

  const selectionMetrics = useMemo(() => {
    if (!selectionRange) return null;
    return computeSelectionMetrics(mushafDataset, selectionRange, surahTexts, getCachedSurahVerses);
  }, [mushafDataset, selectionRange, surahTexts]);

  const hasActiveSelection = Boolean(startSelection || endSelection);
  const startText = startMetrics?.fullText?.trim() ?? '';
  const endText = endMetrics?.fullText?.trim() ?? '';
  const hasBothParts = Boolean(startSelection && endSelection && startText && endText);

  const missingRangeSurahKey = useMemo(() => {
    const set = new Set<number>();
    startMetrics?.missingSurahs.forEach((s) => set.add(s));
    endMetrics?.missingSurahs.forEach((s) => set.add(s));
    selectionMetrics?.missingSurahs.forEach((s) => set.add(s));
    return Array.from(set).sort((a, b) => a - b).join(',');
  }, [startMetrics, endMetrics, selectionMetrics]);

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
    if (hasBothParts) {
      return {
        text: `${startText} ... ${endText}`,
        wasTrimmed: true,
        openingPhrase: startText,
        closingPhrase: endText,
        totalWords: (startMetrics?.wordCount ?? 0) + (endMetrics?.wordCount ?? 0),
      };
    }
    const raw = startText || endText || '';
    if (!raw) return { text: '', wasTrimmed: false, openingPhrase: '', closingPhrase: '', totalWords: 0 };
    return smartTrimArabicAyahsWithMeta(raw);
  }, [hasBothParts, startText, endText, startMetrics?.wordCount, endMetrics?.wordCount]);

  const applyPayload: MushafApplyPayload | null = useMemo(() => {
    if (!selectionMetrics) return null;
    const singleRaw = startText || endText;
    if (!hasBothParts && !singleRaw) return null;

    const finalText = hasBothParts
      ? `${startText} ... ${endText}`
      : useSmartTrim
        ? trimResult.text
        : singleRaw;

    return {
      page: selectionMetrics.pageStr || String(resolvedPage?.print_page ?? resolvedPage?.page_number ?? targetPage),
      surah: selectionMetrics.surahStr,
      ayat: selectionMetrics.ayatStr,
      text: finalText,
      fullText: selectionMetrics.fullText || singleRaw,
      totalLines: selectionMetrics.totalLines,
      pagesCovered: selectionMetrics.pagesCovered,
      wasTrimmed: hasBothParts || (useSmartTrim && trimResult.wasTrimmed),
      ayahCount: selectionMetrics.ayahCount,
    };
  }, [selectionMetrics, hasBothParts, startText, endText, useSmartTrim, trimResult, resolvedPage, targetPage]);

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

  const getAyahLastWordIndex = (surahNum: number, ayahNum: number): number => {
    const raw = getAyahArabic(surahNum, ayahNum);
    if (!raw) return 9999;
    const words = splitAyahWords(raw);
    return words.length > 0 ? words.length - 1 : 9999;
  };

  const commitSlotRange = (
    slot: 'start' | 'end',
    startRef: AyahWordRef,
    endRef: AyahWordRef,
    autoAdvanceToEnd = false
  ) => {
    const normalized = normalizeWordRange(startRef, endRef);
    if (slot === 'start') {
      setStartSelection(normalized);
      if (autoAdvanceToEnd) setActiveSlot('end');
    } else {
      setEndSelection(normalized);
    }
  };

  const resolveEndpointWithAnchor = (
    currentAnchor: { ref: AyahWordRef; fullAyah: boolean },
    clicked: AyahWordRef,
    clickedIsFullAyah: boolean
  ): [AyahWordRef, AyahWordRef] => {
    const anchorAyahPos = currentAnchor.ref.surah * 10000 + currentAnchor.ref.ayah;
    const clickedAyahPos = clicked.surah * 10000 + clicked.ayah;
    const anchorLast = currentAnchor.fullAyah
      ? getAyahLastWordIndex(currentAnchor.ref.surah, currentAnchor.ref.ayah)
      : currentAnchor.ref.wordIndex;
    const clickedLast = clickedIsFullAyah
      ? getAyahLastWordIndex(clicked.surah, clicked.ayah)
      : clicked.wordIndex;

    if (clickedAyahPos === anchorAyahPos) {
      if (currentAnchor.fullAyah && clickedIsFullAyah) {
        return [
          { surah: clicked.surah, ayah: clicked.ayah, wordIndex: 0 },
          { surah: clicked.surah, ayah: clicked.ayah, wordIndex: clickedLast },
        ];
      }
      const aIdx = currentAnchor.fullAyah ? 0 : currentAnchor.ref.wordIndex;
      const cIdx = clickedIsFullAyah ? clickedLast : clicked.wordIndex;
      return [
        { surah: clicked.surah, ayah: clicked.ayah, wordIndex: Math.min(aIdx, cIdx) },
        { surah: clicked.surah, ayah: clicked.ayah, wordIndex: Math.max(aIdx, cIdx) },
      ];
    }

    if (anchorAyahPos < clickedAyahPos) {
      const startWord = currentAnchor.fullAyah ? 0 : currentAnchor.ref.wordIndex;
      const endWord = clickedIsFullAyah ? clickedLast : clicked.wordIndex;
      return [
        { surah: currentAnchor.ref.surah, ayah: currentAnchor.ref.ayah, wordIndex: startWord },
        { surah: clicked.surah, ayah: clicked.ayah, wordIndex: endWord },
      ];
    }

    // Backward selection (clicked earlier ayah than anchor)
    const startWord = clickedIsFullAyah ? 0 : clicked.wordIndex;
    const endWord = currentAnchor.fullAyah ? anchorLast : currentAnchor.ref.wordIndex;
    return [
      { surah: clicked.surah, ayah: clicked.ayah, wordIndex: startWord },
      { surah: currentAnchor.ref.surah, ayah: currentAnchor.ref.ayah, wordIndex: endWord },
    ];
  };

  // Word click inside the active slot (start or end): supports single word or multi-word partial ayah
  const handleWordClick = (surah: number, ayah: number, wordIndex: number) => {
    if (!isSelectable) return;
    const clicked: AyahWordRef = { surah, ayah, wordIndex };
    if (!anchor) {
      setAnchor({ ref: clicked, fullAyah: false });
      commitSlotRange(activeSlot, clicked, clicked, false);
    } else if (!anchor.fullAyah && isSameWordRef(anchor.ref, clicked)) {
      commitSlotRange(activeSlot, clicked, clicked, activeSlot === 'start');
      setAnchor(null);
    } else {
      const [sRef, eRef] = resolveEndpointWithAnchor(anchor, clicked, false);
      commitSlotRange(activeSlot, sRef, eRef, activeSlot === 'start');
      setAnchor(null);
    }
  };

  // Ayah marker (۝) or ayah header click inside the active slot: selects full ayah immediately
  const handleAyahMarkerClick = (surah: number, ayah: number) => {
    if (!isSelectable) return;
    const lastIdx = getAyahLastWordIndex(surah, ayah);
    const startRef: AyahWordRef = { surah, ayah, wordIndex: 0 };
    const endRef: AyahWordRef = { surah, ayah, wordIndex: lastIdx };

    if (!anchor) {
      commitSlotRange(activeSlot, startRef, endRef, activeSlot === 'start');
    } else {
      const [sRef, eRef] = resolveEndpointWithAnchor(anchor, startRef, true);
      commitSlotRange(activeSlot, sRef, eRef, activeSlot === 'start');
      setAnchor(null);
    }
  };

  const handleSelectSlot = (slot: 'start' | 'end') => {
    setActiveSlot(slot);
    setAnchor(null);
  };

  const handleClearSlot = (slot: 'start' | 'end') => {
    if (slot === 'start') setStartSelection(null);
    else setEndSelection(null);
    setActiveSlot(slot);
    setAnchor(null);
  };

  const handleResetSelection = () => {
    setAnchor(null);
    setStartSelection(null);
    setEndSelection(null);
    setActiveSlot('start');
  };

  const handleSurahJump = (surahNum: number) => {
    const startPage = findSurahStartPrintPage(mushafDataset, surahNum);
    if (startPage !== null) {
      setNavPrintPage(startPage);
    }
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
          <select
            value={uniqueSurahs[0] ?? 1}
            onChange={(e) => handleSurahJump(Number(e.target.value))}
            aria-label="সূরা পরিবর্তন করুন"
            title="সূরা নির্বাচন করে সরাসরি সেই সূরার শুরুতে যান"
            className="max-w-[165px] px-2 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600"
          >
            {surahList.map((s) => (
              <option key={s.number} value={s.number}>
                {toBanglaDigits(s.number)}. {s.nameBn}
              </option>
            ))}
          </select>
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
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            <button
              type="button"
              onClick={() => handleSelectSlot('start')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                activeSlot === 'start'
                  ? 'bg-teal-700 text-white border-teal-700'
                  : startSelection
                    ? 'bg-teal-50 text-teal-800 border-teal-300 hover:bg-teal-100'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <span>১. শুরুর অংশ</span>
              {startSelection && (
                <span className="opacity-85 tabular-nums">
                  ({toBanglaDigits(startSelection.start.ayah)}
                  {startSelection.end.ayah !== startSelection.start.ayah
                    ? `–${toBanglaDigits(startSelection.end.ayah)}`
                    : ''}
                  )
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleSelectSlot('end')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                activeSlot === 'end'
                  ? 'bg-indigo-700 text-white border-indigo-700'
                  : endSelection
                    ? 'bg-indigo-50 text-indigo-800 border-indigo-300 hover:bg-indigo-100'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <span>২. শেষের অংশ</span>
              {endSelection && (
                <span className="opacity-85 tabular-nums">
                  ({toBanglaDigits(endSelection.start.ayah)}
                  {endSelection.end.ayah !== endSelection.start.ayah
                    ? `–${toBanglaDigits(endSelection.end.ayah)}`
                    : ''}
                  )
                </span>
              )}
            </button>

            {(startSelection || endSelection || anchor) && (
              <button
                type="button"
                onClick={handleResetSelection}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-500 hover:text-slate-800 font-medium whitespace-nowrap flex-shrink-0"
                title="সব নির্বাচন বাতিল করুন"
              >
                <RotateCcw className="w-3 h-3" />
                <span>রিসেট</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Concise live instruction strip for active slot */}
      {isSelectable && (
        <div
          className={`px-3.5 py-1.5 border-b text-[11px] flex flex-wrap items-center justify-between gap-2 ${
            anchor
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : activeSlot === 'start'
                ? 'bg-teal-50/60 border-teal-100 text-teal-900'
                : 'bg-indigo-50/60 border-indigo-100 text-indigo-900'
          }`}
        >
          <span>
            {anchor
              ? `${activeSlot === 'start' ? 'শুরুর অংশের' : 'শেষের অংশের'} শুরুর শব্দ নির্বাচিত — শেষ শব্দে (বা পূর্ণ আয়াতের ۝ চিহ্নে) ক্লিক করুন।`
              : activeSlot === 'start'
                ? 'প্রশ্নের শুরুর অংশের জন্য যেকোনো শব্দ (আয়াতাংশ) অথবা আয়াত নম্বরে/۝ (পূর্ণ আয়াত) ক্লিক করুন।'
                : 'প্রশ্নের শেষের অংশের জন্য যেকোনো শব্দ (আয়াতাংশ) অথবা আয়াত নম্বরে/۝ (পূর্ণ আয়াত) ক্লিক করুন।'}
          </span>
          {selectionRange && selectionMetrics && (
            <span className="tabular-nums font-medium opacity-85 whitespace-nowrap">
              রেঞ্জ: {formatRangeLabelBn(selectionRange, getSurahNameBn, toBanglaDigits)}
              {selectionMetrics.totalLines > 0 && ` · ${toBanglaDigits(selectionMetrics.totalLines)} লাইন`}
            </span>
          )}
        </div>
      )}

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
                          const segWords = seg.isLoaded && seg.text ? splitAyahWords(seg.text) : [];
                          const markerEndRef: AyahWordRef = {
                            surah: seg.surah,
                            ayah: seg.ayah,
                            wordIndex: getAyahLastWordIndex(seg.surah, seg.ayah),
                          };
                          const markerInStart = isWordInRange(markerEndRef, startSelection);
                          const markerInEnd = isWordInRange(markerEndRef, endSelection);
                          const markerIsAnchor = Boolean(
                            anchor?.fullAyah &&
                              anchor.ref.surah === seg.surah &&
                              anchor.ref.ayah === seg.ayah
                          );

                          return (
                            <span
                              key={seg.key}
                              className={`font-arabic ${
                                compact ? 'text-[18px] sm:text-[20px]' : 'text-[20px] sm:text-[22px]'
                              } leading-[2.05] inline`}
                              style={{ letterSpacing: 0 }}
                            >
                              {!seg.isAyahStart && seg.isFirstOnPage && (
                                <span className="text-amber-700/80 text-sm ml-0.5 select-none">…</span>
                              )}
                              {isSelectable && segWords.length > 0 ? (
                                segWords.map((word, wOffset) => {
                                  const wIdx = seg.wordStartIndex + wOffset;
                                  const wRef: AyahWordRef = {
                                    surah: seg.surah,
                                    ayah: seg.ayah,
                                    wordIndex: wIdx,
                                  };
                                  const inStart = isWordInRange(wRef, startSelection);
                                  const inEnd = isWordInRange(wRef, endSelection);
                                  const wAnchor = Boolean(
                                    anchor &&
                                      (anchor.fullAyah
                                        ? anchor.ref.surah === seg.surah &&
                                          anchor.ref.ayah === seg.ayah
                                        : isSameWordRef(anchor.ref, wRef))
                                  );
                                  const activeHover =
                                    activeSlot === 'start'
                                      ? 'hover:bg-teal-50 text-slate-900'
                                      : 'hover:bg-indigo-50 text-slate-900';

                                  return (
                                    <span
                                      key={wordRefKey(wRef)}
                                      role="button"
                                      tabIndex={0}
                                      onClick={() => handleWordClick(seg.surah, seg.ayah, wIdx)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                          e.preventDefault();
                                          handleWordClick(seg.surah, seg.ayah, wIdx);
                                        }
                                      }}
                                      title={`${getSurahNameBn(seg.surah)} · আয়াত ${toBanglaDigits(seg.ayah)} · শব্দ ${toBanglaDigits(wIdx + 1)} (${activeSlot === 'start' ? 'শুরুর অংশ' : 'শেষের অংশ'})`}
                                      className={`cursor-pointer rounded px-0.5 mx-[1px] transition-colors inline-block focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                                        wAnchor
                                          ? 'bg-amber-300/90 text-slate-950 ring-1 ring-amber-600/70'
                                          : inEnd && inStart
                                            ? 'bg-purple-100/95 text-purple-950'
                                            : inEnd
                                              ? 'bg-indigo-100/95 text-indigo-950'
                                              : inStart
                                                ? 'bg-teal-100/95 text-teal-950'
                                                : activeHover
                                      }`}
                                    >
                                      {word}
                                    </span>
                                  );
                                })
                              ) : (
                                <span
                                  className={`rounded px-1 ${
                                    isAyahInRange({ surah: seg.surah, ayah: seg.ayah }, selectionRange)
                                      ? 'bg-teal-100/70 text-teal-950'
                                      : 'text-slate-900'
                                  }`}
                                >
                                  {seg.isLoaded ? seg.text || (seg.isAyahEnd ? '' : '…') : '...'}
                                </span>
                              )}
                              {seg.isAyahEnd && (
                                <span
                                  role={isSelectable ? 'button' : undefined}
                                  tabIndex={isSelectable ? 0 : undefined}
                                  onClick={() => handleAyahMarkerClick(seg.surah, seg.ayah)}
                                  onKeyDown={(e) => {
                                    if (isSelectable && (e.key === 'Enter' || e.key === ' ')) {
                                      e.preventDefault();
                                      handleAyahMarkerClick(seg.surah, seg.ayah);
                                    }
                                  }}
                                  title={
                                    isSelectable
                                      ? `${activeSlot === 'start' ? 'শুরুর অংশে' : 'শেষের অংশে'} পূর্ণ আয়াত ${toBanglaDigits(seg.ayah)} নির্বাচন করুন`
                                      : undefined
                                  }
                                  className={`mx-1 px-0.5 rounded text-[0.78em] inline-block select-none transition-colors ${
                                    isSelectable
                                      ? activeSlot === 'start'
                                        ? 'cursor-pointer hover:bg-teal-200/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600'
                                        : 'cursor-pointer hover:bg-indigo-200/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600'
                                      : ''
                                  } ${
                                    markerIsAnchor
                                      ? 'bg-amber-300/90 text-slate-950 font-bold ring-1 ring-amber-600/70'
                                      : markerInEnd
                                        ? 'bg-indigo-100/95 text-indigo-800 font-bold'
                                        : markerInStart
                                          ? 'bg-teal-100/95 text-teal-800 font-bold'
                                          : 'text-amber-800'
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
              const hasStartOnAyah = Boolean(
                startSelection &&
                  compareAyahRefs(ref, { surah: startSelection.start.surah, ayah: startSelection.start.ayah }) >= 0 &&
                  compareAyahRefs(ref, { surah: startSelection.end.surah, ayah: startSelection.end.ayah }) <= 0
              );
              const hasEndOnAyah = Boolean(
                endSelection &&
                  compareAyahRefs(ref, { surah: endSelection.start.surah, ayah: endSelection.start.ayah }) >= 0 &&
                  compareAyahRefs(ref, { surah: endSelection.end.surah, ayah: endSelection.end.ayah }) <= 0
              );
              const isAyahAnchor = Boolean(
                anchor &&
                  anchor.ref.surah === block.surahNumber &&
                  anchor.ref.ayah === block.ayahNumber
              );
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
                    className={`px-4 py-3 transition-colors ${
                      isAyahAnchor && anchor?.fullAyah
                        ? 'bg-amber-50'
                        : hasEndOnAyah && hasStartOnAyah
                          ? 'bg-purple-50/50'
                          : hasEndOnAyah
                            ? 'bg-indigo-50/60'
                            : hasStartOnAyah
                              ? 'bg-teal-50/60'
                              : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 mb-1.5 tabular-nums">
                      <button
                        type="button"
                        disabled={!isSelectable}
                        onClick={() => handleAyahMarkerClick(block.surahNumber, block.ayahNumber)}
                        title={
                          isSelectable
                            ? `${activeSlot === 'start' ? 'শুরুর অংশে' : 'শেষের অংশে'} পূর্ণ আয়াত ${toBanglaDigits(block.ayahNumber)} নির্বাচন করুন`
                            : undefined
                        }
                        className={`text-left rounded px-1.5 py-0.5 -ml-1.5 transition-colors ${
                          isSelectable
                            ? activeSlot === 'start'
                              ? 'hover:bg-teal-100 cursor-pointer'
                              : 'hover:bg-indigo-100 cursor-pointer'
                            : ''
                        } ${
                          hasEndOnAyah
                            ? 'font-semibold text-indigo-800'
                            : hasStartOnAyah
                              ? 'font-semibold text-teal-800'
                              : 'text-slate-700 font-medium'
                        }`}
                      >
                        আয়াত {toBanglaDigits(block.ayahNumber)}
                        {hasStartOnAyah && (
                          <span className="ml-2 text-teal-700 font-semibold">· শুরুর অংশ</span>
                        )}
                        {hasEndOnAyah && (
                          <span className="ml-2 text-indigo-700 font-semibold">· শেষের অংশ</span>
                        )}
                        {isAyahAnchor && (
                          <span className="ml-2 text-amber-800">· নির্বাচন চলছে</span>
                        )}
                      </button>
                      <span className="text-slate-500">
                        {block.isPartialFromPrev && 'আগের পৃষ্ঠা থেকে চলমান · '}
                        {block.continuesToNext && 'পরের পৃষ্ঠায় চলমান · '}
                        {lineLabel}
                      </span>
                    </div>
                    {isSelectable && arabic ? (
                      <p
                        dir="rtl"
                        className="font-arabic text-xl sm:text-2xl leading-[2.1] text-slate-900 text-right flex flex-wrap gap-x-1 gap-y-0.5 justify-start"
                        style={{ letterSpacing: 0 }}
                      >
                        {splitAyahWords(arabic).map((word, wIdx) => {
                          const wRef: AyahWordRef = {
                            surah: block.surahNumber,
                            ayah: block.ayahNumber,
                            wordIndex: wIdx,
                          };
                          const inStart = isWordInRange(wRef, startSelection);
                          const inEnd = isWordInRange(wRef, endSelection);
                          const wAnchor = Boolean(
                            anchor &&
                              (anchor.fullAyah
                                ? anchor.ref.surah === block.surahNumber &&
                                  anchor.ref.ayah === block.ayahNumber
                                : isSameWordRef(anchor.ref, wRef))
                          );
                          return (
                            <span
                              key={wordRefKey(wRef)}
                              role="button"
                              tabIndex={0}
                              onClick={() => handleWordClick(block.surahNumber, block.ayahNumber, wIdx)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  handleWordClick(block.surahNumber, block.ayahNumber, wIdx);
                                }
                              }}
                              title={`আয়াত ${toBanglaDigits(block.ayahNumber)} · শব্দ ${toBanglaDigits(wIdx + 1)}`}
                              className={`cursor-pointer rounded px-1 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                                wAnchor
                                  ? 'bg-amber-300/90 text-slate-950 ring-1 ring-amber-600/70'
                                  : inEnd && inStart
                                    ? 'bg-purple-100/95 text-purple-950'
                                    : inEnd
                                      ? 'bg-indigo-100/95 text-indigo-950'
                                      : inStart
                                        ? 'bg-teal-100/95 text-teal-950'
                                        : activeSlot === 'start'
                                          ? 'hover:bg-teal-50 text-slate-900'
                                          : 'hover:bg-indigo-50 text-slate-900'
                              }`}
                            >
                              {word}
                            </span>
                          );
                        })}
                      </p>
                    ) : (
                      <p
                        dir="rtl"
                        className="font-arabic text-xl sm:text-2xl leading-[2.1] text-slate-900 text-right"
                        style={{ letterSpacing: 0 }}
                      >
                        {arabic ?? 'লোড হচ্ছে...'}
                      </p>
                    )}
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

      {/* Two-Part Preview & Apply Footer */}
      {renderApplyBar && (
        <div className="border-t border-slate-200 bg-slate-50 px-3.5 py-3 space-y-2.5">
          {hasActiveSelection && selectionMetrics ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div
                  onClick={() => handleSelectSlot('start')}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') handleSelectSlot('start');
                  }}
                  className={`rounded-lg border px-2.5 py-1.5 cursor-pointer transition-colors ${
                    activeSlot === 'start'
                      ? 'bg-teal-50/90 border-teal-400'
                      : 'bg-white border-slate-200 hover:border-teal-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-teal-800 mb-0.5">
                    <span>১. শুরুর অংশ</span>
                    {startSelection && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleClearSlot('start');
                        }}
                        aria-label="শুরুর অংশ মুছুন"
                        className="text-slate-400 hover:text-slate-700"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <p
                    dir="rtl"
                    className="font-arabic text-sm sm:text-base leading-[1.85] text-slate-900 text-right truncate"
                    style={{ letterSpacing: 0 }}
                  >
                    {startText || 'নির্বাচন করা হয়নি'}
                  </p>
                </div>

                <div
                  onClick={() => handleSelectSlot('end')}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') handleSelectSlot('end');
                  }}
                  className={`rounded-lg border px-2.5 py-1.5 cursor-pointer transition-colors ${
                    activeSlot === 'end'
                      ? 'bg-indigo-50/90 border-indigo-400'
                      : 'bg-white border-slate-200 hover:border-indigo-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-indigo-800 mb-0.5">
                    <span>২. শেষের অংশ</span>
                    {endSelection && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleClearSlot('end');
                        }}
                        aria-label="শেষের অংশ মুছুন"
                        className="text-slate-400 hover:text-slate-700"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <p
                    dir="rtl"
                    className="font-arabic text-sm sm:text-base leading-[1.85] text-slate-900 text-right truncate"
                    style={{ letterSpacing: 0 }}
                  >
                    {endText || 'নির্বাচন করা হয়নি (ঐচ্ছিক)'}
                  </p>
                </div>
              </div>

              {!hasBothParts && (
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
                  <span className="text-slate-500 text-[11px]">
                    {rangeLoading
                      ? 'নির্বাচিত আয়াতের টেক্সট লোড হচ্ছে...'
                      : 'চাইলে “২. শেষের অংশ” নির্বাচন করুন'}
                  </span>
                </div>
              )}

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
              প্রথমে প্রশ্নের <strong>১. শুরুর অংশ</strong> এবং এরপর <strong>২. শেষের অংশ</strong>-এর জন্য যেকোনো শব্দ বা পূর্ণ আয়াত (۝) নির্বাচন করুন।
            </p>
          )}
        </div>
      )}
    </div>
  );
};

export default MushafPageViewer;
