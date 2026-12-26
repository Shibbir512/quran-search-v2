import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { X, Search, CheckSquare, Square, Loader2, BookOpen, Scissors } from 'lucide-react';
import { findPageForVerse, getPageVerseRanges, getJuzForPage, toPrintPageNumber } from '../utils/quranData';
import {
  HAFEZI_PARA_PAGE_RANGES,
  clampPageInPara,
  getHafeziPrintPageFromPara,
  getHafeziTotalPagesInPara,
  getVerifiedPageRecord,
  loadActiveMushafDataset,
} from '../utils/mushafDataStore';
import { surahList, getSurahByNumber, toBanglaDigits, toEnglishDigits } from '../utils/surahData';
import {
  detectSurahAyahShorthand,
  parseSurahAyahRangeInput,
} from '../utils/surahAyahInputParser';
import { NumericComboInput, type NumericComboOption } from './NumericComboInput';
import { SurahQuickInput } from './SurahQuickInput';
import { normalizeArabicWordWhitespace, smartTrimArabicAyahs } from '../utils/arabicTrim';
import { fetchSurahVerses } from '../utils/quranApiService';
import type { MushafDataset } from '../utils/mushafTypes';
import type { AyahSelectionRange } from '../utils/mushafLayout';
import { MushafPageViewer, type MushafApplyPayload } from './MushafPageViewer';

interface QuranSearchToolProps {
  onClose: () => void;
  onDataFetched: (data: { page: string; surah: string; ayat: string; text: string }) => void;
}

interface Verse {
  surah: number;
  ayah: number;
  arabic: string;
}

type SearchMode = 'page' | 'surah';

const verseKey = (v: Verse) => `${v.surah}:${v.ayah}`;

const QuranSearchTool: React.FC<QuranSearchToolProps> = ({ onClose, onDataFetched }) => {
  const [mode, setMode] = useState<SearchMode>('page');

  // Hafezi 15-line Page Search States (single source of truth via mushafDataStore)
  const [selectedPara, setSelectedPara] = useState<number | null>(null);
  const [selectedPageInPara, setSelectedPageInPara] = useState<number | null>(null);

  const selectedJuz = selectedPara ? String(selectedPara) : '';
  const selectedPage = useMemo(() => {
    if (!selectedPara || !selectedPageInPara) return '';
    const printPage = getHafeziPrintPageFromPara(selectedPara, selectedPageInPara);
    return printPage ? String(printPage - 1) : '';
  }, [selectedPara, selectedPageInPara]);

  const paraOptions: NumericComboOption[] = useMemo(
    () =>
      HAFEZI_PARA_PAGE_RANGES.map((r) => ({
        value: r.para,
        label: `পারা ${toBanglaDigits(r.para)}`,
        sublabel: `${toBanglaDigits(r.endPrint - r.startPrint + 1)} পৃঃ`,
      })),
    []
  );

  const maxPagesInSelectedPara = selectedPara ? getHafeziTotalPagesInPara(selectedPara) : 20;

  const pageInParaOptions: NumericComboOption[] = useMemo(() => {
    if (!selectedPara) return [];
    const range = HAFEZI_PARA_PAGE_RANGES[selectedPara - 1];
    if (!range) return [];
    const total = range.endPrint - range.startPrint + 1;
    return Array.from({ length: total }, (_, idx) => {
      const pip = idx + 1;
      const printPage = range.startPrint + idx;
      return {
        value: pip,
        label: `পৃষ্ঠা ${toBanglaDigits(pip)}`,
        sublabel: `মোট ${toBanglaDigits(printPage)}`,
      };
    });
  }, [selectedPara]);

  const handleParaChange = (nextPara: number | null) => {
    setSelectedPara(nextPara);
    if (!nextPara) {
      setSelectedPageInPara(null);
      return;
    }
    setSelectedPageInPara((prev) =>
      prev !== null ? clampPageInPara(nextPara, prev) : null
    );
  };

  // Surah / Ayat Search States
  const [selectedSurah, setSelectedSurah] = useState<string>('2');
  const [fromAyahInput, setFromAyahInput] = useState<string>('1');
  const [toAyahInput, setToAyahInput] = useState<string>('5');
  const [surahValidationError, setSurahValidationError] = useState<string | null>(null);

  // Shared States
  const [fetchedVerses, setFetchedVerses] = useState<Verse[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detectedPage, setDetectedPage] = useState<string>('');
  const [useSmartTrim, setUseSmartTrim] = useState<boolean>(true);
  const [mushafDataset, setMushafDataset] = useState<MushafDataset | null>(null);
  const [viewerPayload, setViewerPayload] = useState<MushafApplyPayload | null>(null);

  // Lazy-load verified 610-page 15-line Mushaf dataset (cached across opens)
  useEffect(() => {
    let active = true;
    loadActiveMushafDataset()
      .then((ds) => {
        if (active && ds.pages.length > 0) setMushafDataset(ds);
      })
      .catch(() => {
        // Fallback flat list remains available if dataset load fails
      });
    return () => {
      active = false;
    };
  }, []);

  const handleFetch = async (
    overrideOnlinePage?: string,
    overrideSurahRange?: { surah: number; fromAyah: number; toAyah: number }
  ) => {
    setLoading(true);
    setError(null);
    setSurahValidationError(null);
    setFetchedVerses([]);
    setSelectedKeys(new Set());
    setDetectedPage('');
    setViewerPayload(null);

    try {
      if (mode === 'page') {
        const targetOnline = overrideOnlinePage ?? selectedPage;
        if (!targetOnline) {
          throw new Error('অনুগ্রহ করে পারা এবং পৃষ্ঠা নির্বাচন করুন।');
        }
        await fetchExactHafeziPage(targetOnline);
      } else {
        if (overrideSurahRange) {
          setSelectedSurah(String(overrideSurahRange.surah));
          setFromAyahInput(String(overrideSurahRange.fromAyah));
          setToAyahInput(String(overrideSurahRange.toAyah));
          await fetchBySurahAyat(
            String(overrideSurahRange.surah),
            `${overrideSurahRange.fromAyah}-${overrideSurahRange.toAyah}`
          );
          return;
        }
        const parsed = parseSurahAyahRangeInput(selectedSurah, fromAyahInput, toAyahInput);
        if (!parsed.ok) {
          setSurahValidationError(parsed.errorBn);
          return;
        }
        const { surah, fromAyah, toAyah } = parsed.value;
        setSelectedSurah(String(surah));
        setFromAyahInput(String(fromAyah));
        setToAyahInput(String(toAyah));
        await fetchBySurahAyat(String(surah), `${fromAyah}-${toAyah}`);
      }
    } catch (err: any) {
      console.error('Error fetching verses:', err);
      setError(err?.message || 'আয়াত লোড করতে সমস্যা হয়েছে। ইন্টারনেট সংযোগ পরীক্ষা করুন।');
    } finally {
      setLoading(false);
    }
  };

  // Exact 15-line Hafezi page mapping lookup using pageData ranges instead of mismatched 604-page API endpoint
  const fetchExactHafeziPage = async (page: string) => {
    const segments = getPageVerseRanges(page);
    if (segments.length === 0) {
      throw new Error(`পৃষ্ঠা ${toBanglaDigits(page)} এর ১৫ লাইন ম্যাপিং পাওয়া যায়নি।`);
    }

    const uniqueSurahs = Array.from(new Set(segments.map((seg) => seg.surah)));
    const surahEntries = await Promise.all(
      uniqueSurahs.map(async (sNum) => ({ sNum, ayahs: await fetchSurahVerses(sNum) }))
    );
    const surahMap = new Map(surahEntries.map((entry) => [entry.sNum, entry.ayahs]));

    const exactVerses: Verse[] = [];
    for (const seg of segments) {
      const ayahs = surahMap.get(seg.surah) || [];
      ayahs
        .filter((a) => a.ayah >= seg.fromAyah && a.ayah <= seg.toAyah)
        .forEach((a) => {
          exactVerses.push({
            surah: seg.surah,
            ayah: a.ayah,
            arabic: a.arabic,
          });
        });
    }

    if (exactVerses.length === 0) {
      throw new Error('এই পৃষ্ঠার আয়াতগুলো লোড করা যায়নি।');
    }

    setFetchedVerses(exactVerses);
    setSelectedKeys(new Set(exactVerses.map(verseKey)));
    setDetectedPage(page);
  };

  const fetchBySurahAyat = async (surahStr: string, ayatStr: string) => {
    const cleanSurahStr = toEnglishDigits(surahStr);
    const cleanAyatStr = toEnglishDigits(ayatStr);

    const surah = parseInt(cleanSurahStr, 10);
    if (Number.isNaN(surah) || surah < 1 || surah > 114) {
      throw new Error('অবৈধ সূরা নম্বর। ১ থেকে ১১৪ এর মধ্যে নির্বাচন করুন।');
    }

    const targetAyahs = new Set<number>();
    const parts = cleanAyatStr.split(/,|،/);

    parts.forEach((part) => {
      const trimmed = part.trim();
      if (!trimmed) return;
      if (trimmed.includes('-')) {
        const [startStr, endStr] = trimmed.split('-');
        const start = parseInt(startStr.trim(), 10);
        const end = parseInt(endStr.trim(), 10);
        if (!Number.isNaN(start) && !Number.isNaN(end)) {
          const low = Math.min(start, end);
          const high = Math.max(start, end);
          for (let i = low; i <= high; i++) {
            targetAyahs.add(i);
          }
        }
      } else {
        const val = parseInt(trimmed, 10);
        if (!Number.isNaN(val)) {
          targetAyahs.add(val);
        }
      }
    });

    if (targetAyahs.size === 0) {
      throw new Error('অবৈধ আয়াত নম্বর। উদাহরণ: 1-5 বা ১,৩,৫।');
    }

    const ayahs = await fetchSurahVerses(surah);
    const filtered = ayahs
      .filter((a) => targetAyahs.has(a.ayah))
      .map((a) => ({
        surah,
        ayah: a.ayah,
        arabic: a.arabic,
      }));

    if (filtered.length === 0) {
      throw new Error('প্রদত্ত নম্বরের কোনো আয়াত খুঁজে পাওয়া যায়নি।');
    }

    setFetchedVerses(filtered);
    setSelectedKeys(new Set(filtered.map(verseKey)));

    const first = filtered[0];
    const foundPage = findPageForVerse(first.surah, first.ayah);
    if (foundPage) {
      setDetectedPage(foundPage);
    }
  };

  const toggleVerse = (v: Verse) => {
    const key = verseKey(v);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectAll = () => setSelectedKeys(new Set(fetchedVerses.map(verseKey)));
  const clearAll = () => setSelectedKeys(new Set());

  const selectedVerses = useMemo(
    () => fetchedVerses.filter((v) => selectedKeys.has(verseKey(v))),
    [fetchedVerses, selectedKeys]
  );

  const fullSelectedText = useMemo(
    () => selectedVerses.map((v) => v.arabic).join(' ۝ '),
    [selectedVerses]
  );

  const trimmedPreviewText = useMemo(
    () => smartTrimArabicAyahs(fullSelectedText),
    [fullSelectedText]
  );

  const normalizedFullSelectedText = normalizeArabicWordWhitespace(fullSelectedText);
  const wasTrimmed =
    normalizedFullSelectedText.length > 0 && trimmedPreviewText !== normalizedFullSelectedText;

  const initialViewerSelection: AyahSelectionRange | null = useMemo(() => {
    if (fetchedVerses.length === 0) return null;
    const first = fetchedVerses[0];
    const last = fetchedVerses[fetchedVerses.length - 1];
    return {
      start: { surah: first.surah, ayah: first.ayah },
      end: { surah: last.surah, ayah: last.ayah },
    };
  }, [fetchedVerses]);

  const viewerTargetPrintPage = useMemo(() => {
    const rawPage = detectedPage || selectedPage;
    const onlineNum = parseInt(rawPage, 10);
    if (Number.isFinite(onlineNum) && onlineNum > 0) {
      const verified = getVerifiedPageRecord(onlineNum);
      if (verified?.print_page) return verified.print_page;
      const converted = parseInt(toPrintPageNumber(rawPage), 10);
      if (Number.isFinite(converted) && converted > 0) return converted;
    }
    return 3;
  }, [detectedPage, selectedPage]);

  const handleViewerSelectionChange = useCallback(
    (_range: AyahSelectionRange | null, payload: MushafApplyPayload | null) => {
      setViewerPayload(payload);
    },
    []
  );

  const handleUseData = () => {
    // Use interactive 15-line Mushaf selection when active
    if (mushafDataset && viewerPayload) {
      onDataFetched({
        page: viewerPayload.page,
        surah: viewerPayload.surah,
        ayat: viewerPayload.ayat,
        text: viewerPayload.text,
      });
      onClose();
      return;
    }

    if (selectedVerses.length === 0) return;

    const surahMap = new Map<number, number[]>();
    selectedVerses.forEach((v) => {
      if (!surahMap.has(v.surah)) surahMap.set(v.surah, []);
      surahMap.get(v.surah)?.push(v.ayah);
    });

    const surahParts: string[] = [];
    const ayatParts: string[] = [];

    surahMap.forEach((ayahs, surahNum) => {
      surahParts.push(String(surahNum));
      const sorted = [...ayahs].sort((a, b) => a - b);
      let rangeStart = sorted[0];
      let prev = sorted[0];
      const ranges: string[] = [];

      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i] !== prev + 1) {
          ranges.push(rangeStart === prev ? `${rangeStart}` : `${rangeStart}-${prev}`);
          rangeStart = sorted[i];
        }
        prev = sorted[i];
      }
      ranges.push(rangeStart === prev ? `${rangeStart}` : `${rangeStart}-${prev}`);
      ayatParts.push(ranges.join(', '));
    });

    const firstSelected = selectedVerses[0];
    const autoOnlinePage =
      findPageForVerse(firstSelected.surah, firstSelected.ayah) || detectedPage || selectedPage;
    const onlineNum = parseInt(autoOnlinePage, 10);
    const verifiedRecord = Number.isFinite(onlineNum) ? getVerifiedPageRecord(onlineNum) : undefined;
    const printPage = verifiedRecord?.print_page
      ? String(verifiedRecord.print_page)
      : toPrintPageNumber(autoOnlinePage);

    onDataFetched({
      page: printPage,
      surah: surahParts.join(', '),
      ayat: ayatParts.join(', '),
      text: useSmartTrim ? trimmedPreviewText : fullSelectedText,
    });
    onClose();
  };

  const activeSurahInfo = getSurahByNumber(parseInt(selectedSurah, 10));
  const selectedPageSegments = selectedPage ? getPageVerseRanges(selectedPage) : [];
  const detectedJuzInfo = detectedPage ? getJuzForPage(parseInt(detectedPage, 10)) : null;
  const usingMushafViewer = Boolean(mushafDataset && fetchedVerses.length > 0 && !loading);
  const canConfirmSelection = usingMushafViewer
    ? Boolean(viewerPayload)
    : selectedKeys.size > 0 && !loading;
  const confirmCount = usingMushafViewer ? (viewerPayload?.ayahCount ?? 0) : selectedKeys.size;

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px] flex justify-center items-end sm:items-center p-0 sm:p-4 z-50 no-print">
      <div className="bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 w-full max-w-4xl max-h-[94vh] sm:max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <header className="px-4 sm:px-6 py-4 border-b border-slate-200 flex justify-between items-center bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center flex-shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                কুরআন থেকে আয়াত নির্বাচন
              </h2>
              <p className="text-xs text-slate-500">
                নির্ভুল ১৫ লাইন (হাফেজী ৬১০ পৃষ্ঠা) ম্যাপিং অনুযায়ী
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg p-1.5 transition-colors"
            aria-label="বন্ধ করুন"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* Mode Segmented Control */}
        <div className="px-4 sm:px-6 pt-3 pb-0 bg-white border-b border-slate-200">
          <div className="flex gap-1 p-1 bg-slate-100 rounded-lg mb-3">
            <button
              onClick={() => {
                setMode('page');
                setFetchedVerses([]);
                setSelectedKeys(new Set());
                setError(null);
              }}
              className={`flex-1 py-2 px-3 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                mode === 'page'
                  ? 'bg-white text-teal-800 border border-slate-200/80'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              পারা / হাফেজী পৃষ্ঠা
            </button>
            <button
              onClick={() => {
                setMode('surah');
                setFetchedVerses([]);
                setSelectedKeys(new Set());
                setError(null);
              }}
              className={`flex-1 py-2 px-3 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                mode === 'surah'
                  ? 'bg-white text-teal-800 border border-slate-200/80'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              সূরা ও আয়াত নম্বর
            </button>
          </div>
        </div>

        {/* Body */}
        <main className="p-4 sm:p-6 flex-1 overflow-y-auto space-y-4">
          {mode === 'page' ? (
            <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-4">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    পারা (১–৩০)
                  </label>
                  <NumericComboInput
                    value={selectedPara}
                    min={1}
                    max={30}
                    options={paraOptions}
                    onChange={handleParaChange}
                    placeholder="যেমন: ৭ বা 7"
                    ariaLabel="পারা"
                    rangeHintPrefix="পারা"
                    size="md"
                  />
                </div>

                <div className="sm:col-span-5">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    হাফেজী পৃষ্ঠা{' '}
                    {selectedPara && (
                      <span className="font-normal text-slate-500 tabular-nums">
                        (১–{toBanglaDigits(maxPagesInSelectedPara)})
                      </span>
                    )}
                  </label>
                  <NumericComboInput
                    value={selectedPageInPara}
                    min={1}
                    max={maxPagesInSelectedPara}
                    options={pageInParaOptions}
                    disabled={!selectedPara}
                    onChange={setSelectedPageInPara}
                    onEnterCommit={(pip) => {
                      if (!selectedPara) return;
                      const pp = getHafeziPrintPageFromPara(selectedPara, pip);
                      if (pp) void handleFetch(String(pp - 1));
                    }}
                    placeholder={
                      selectedPara
                        ? `১–${toBanglaDigits(maxPagesInSelectedPara)} লিখুন বা সিলেক্ট করুন`
                        : 'আগে পারা সিলেক্ট করুন'
                    }
                    ariaLabel="হাফেজী পৃষ্ঠা"
                    rangeHintPrefix="পৃষ্ঠা"
                    size="md"
                  />
                </div>

                <div className="sm:col-span-3">
                  <button
                    onClick={() => void handleFetch()}
                    disabled={!selectedPage || loading}
                    className="w-full inline-flex items-center justify-center gap-2 bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white text-sm font-semibold py-2.5 px-4 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                    <span>{loading ? 'লোড...' : 'আয়াত আনুন'}</span>
                  </button>
                </div>
              </div>

              {selectedPageSegments.length > 0 && (
                <p className="text-xs text-slate-600 pt-1">
                  এই পৃষ্ঠায় রয়েছে:{' '}
                  <span className="font-medium text-slate-800">
                    {selectedPageSegments
                      .map((seg) => {
                        const s = getSurahByNumber(seg.surah);
                        return `${s ? `${toBanglaDigits(s.number)}. ${s.nameBn}` : `সূরা ${toBanglaDigits(seg.surah)}`} (${toBanglaDigits(seg.fromAyah)}–${toBanglaDigits(seg.toAyah)})`;
                      })
                      .join(' · ')}
                  </span>
                </p>
              )}
            </div>
          ) : (
            <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-5">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    সূরা (১–১১৪ বা নাম)
                  </label>
                  <SurahQuickInput
                    value={parseInt(selectedSurah, 10) || null}
                    onChange={(num) => {
                      setSelectedSurah(num ? String(num) : '');
                      setSurahValidationError(null);
                    }}
                    onShorthandDetected={(sh) => {
                      setSelectedSurah(String(sh.surah));
                      setFromAyahInput(String(sh.fromAyah));
                      setToAyahInput(String(sh.toAyah));
                      setSurahValidationError(null);
                    }}
                    onEnterCommit={(surahNum) => {
                      const sh = detectSurahAyahShorthand(fromAyahInput);
                      if (sh) {
                        void handleFetch(undefined, sh);
                      } else if (fromAyahInput.trim()) {
                        const parsed = parseSurahAyahRangeInput(
                          String(surahNum),
                          fromAyahInput,
                          toAyahInput
                        );
                        if (!parsed.ok) {
                          setSurahValidationError(parsed.errorBn);
                        } else {
                          void handleFetch(undefined, parsed.value);
                        }
                      }
                    }}
                    placeholder="যেমন: ২, বাক্বারাহ বা ২:২২০-২২২"
                    ariaLabel="সূরা নির্বাচন করুন"
                    size="md"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    শুরু আয়াত
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={fromAyahInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSurahValidationError(null);
                      const sh = detectSurahAyahShorthand(val);
                      if (sh) {
                        setSelectedSurah(String(sh.surah));
                        setFromAyahInput(String(sh.fromAyah));
                        setToAyahInput(String(sh.toAyah));
                      } else {
                        setFromAyahInput(val);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleFetch();
                      }
                    }}
                    placeholder="২২০"
                    aria-label="শুরু আয়াত"
                    className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    শেষ আয়াত
                    {activeSurahInfo && (
                      <span className="font-normal text-slate-500 text-[10px] ml-1">
                        (/{toBanglaDigits(activeSurahInfo.ayahCount)})
                      </span>
                    )}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={toAyahInput}
                    onChange={(e) => {
                      setSurahValidationError(null);
                      setToAyahInput(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleFetch();
                      }
                    }}
                    placeholder="২২২"
                    aria-label="শেষ আয়াত"
                    className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                <div className="sm:col-span-3">
                  <button
                    type="button"
                    onClick={() => void handleFetch()}
                    disabled={!selectedSurah || !fromAyahInput.trim() || loading}
                    className="w-full inline-flex items-center justify-center gap-2 bg-[#0F5C7A] hover:bg-teal-800 disabled:bg-slate-300 text-white text-sm font-semibold py-2.5 px-4 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                    <span>{loading ? 'লোড...' : 'আনুন'}</span>
                  </button>
                </div>
              </div>
              {surahValidationError && (
                <p className="text-xs font-medium text-red-600">{surahValidationError}</p>
              )}
              <p className="text-[11px] text-slate-500">
                টিপস: সরাসরি <span className="font-semibold text-slate-700">2:220-222</span> বা{' '}
                <span className="font-semibold text-slate-700">২:২২০–২২২</span> পেস্ট করে{' '}
                <span className="font-semibold text-slate-700">Enter</span> চাপুন। শেষ আয়াত ফাঁকা রাখলে শুধু একক আয়াত আনবে।
              </p>
            </div>
          )}

          {error && (
            <div className="p-3.5 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm">
              {error}
            </div>
          )}

          {/* Results */}
          {loading ? (
            <div className="flex flex-col items-center justify-center h-44 text-slate-500 gap-2">
              <Loader2 className="w-7 h-7 animate-spin text-teal-700" />
              <p className="text-sm">ইন্দোপাক হরফে আয়াত লোড হচ্ছে...</p>
            </div>
          ) : usingMushafViewer && mushafDataset ? (
            <MushafPageViewer
              mushafDataset={mushafDataset}
              targetPage={viewerTargetPrintPage}
              initialSelection={initialViewerSelection}
              initialViewMode="mushaf"
              selectable
              showApplyBar
              defaultUseSmartTrim={useSmartTrim}
              onSelectionChange={handleViewerSelectionChange}
              canvasMaxHeightClass="max-h-[44vh]"
            />
          ) : fetchedVerses.length > 0 ? (
            <div className="space-y-3">
              {/* Selection toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="text-xs sm:text-sm text-slate-600 tabular-nums">
                  নির্বাচিত: <strong className="text-slate-900">{toBanglaDigits(selectedKeys.size)}</strong> /{' '}
                  {toBanglaDigits(fetchedVerses.length)} আয়াত
                  {detectedPage && (
                    <>
                      <span className="mx-2 text-slate-300">·</span>
                      <span>
                        হাফেজী পৃষ্ঠা (প্রিন্ট):{' '}
                        <strong className="text-teal-800">
                          {toBanglaDigits(
                            getVerifiedPageRecord(parseInt(detectedPage, 10))?.print_page ??
                              toPrintPageNumber(detectedPage)
                          )}
                        </strong>
                      </span>
                    </>
                  )}
                  {detectedJuzInfo && (
                    <>
                      <span className="mx-2 text-slate-300">·</span>
                      <span>পারা {toBanglaDigits(detectedJuzInfo.juz)}</span>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
                  <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={useSmartTrim}
                      onChange={(e) => setUseSmartTrim(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <Scissors className="w-3.5 h-3.5 text-teal-700" />
                    <span>স্মার্ট সংক্ষিপ্ত (শুরু ... শেষ)</span>
                  </label>
                  <span className="text-slate-300 hidden sm:inline">|</span>
                  <button
                    onClick={selectAll}
                    className="text-teal-700 hover:text-teal-900 inline-flex items-center gap-1"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    সব নির্বাচন
                  </button>
                  <button
                    onClick={clearAll}
                    className="text-slate-500 hover:text-slate-800 inline-flex items-center gap-1"
                  >
                    <Square className="w-3.5 h-3.5" />
                    সব বাতিল
                  </button>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 max-h-72 sm:max-h-80 overflow-y-auto bg-white">
                {fetchedVerses.map((v) => {
                  const key = verseKey(v);
                  const checked = selectedKeys.has(key);
                  const sInfo = getSurahByNumber(v.surah);

                  return (
                    <label
                      key={key}
                      className={`flex items-start gap-3 p-3.5 sm:p-4 cursor-pointer transition-colors ${
                        checked ? 'bg-teal-50/50 hover:bg-teal-50/80' : 'hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleVerse(v)}
                        className="mt-1.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 flex-shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between text-xs text-slate-500 mb-1 tabular-nums">
                          <span>
                            {sInfo ? sInfo.nameBn : `সূরা ${toBanglaDigits(v.surah)}`} ({toBanglaDigits(v.surah)})
                          </span>
                          <span>আয়াত {toBanglaDigits(v.ayah)}</span>
                        </div>
                        <p className="text-xl sm:text-2xl leading-[2] font-arabic text-slate-900">
                          {v.arabic}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>

              {useSmartTrim && selectedVerses.length > 0 && (
                <div className="border border-teal-200 bg-teal-50/40 rounded-xl p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-teal-800 inline-flex items-center gap-1.5">
                      <Scissors className="w-3.5 h-3.5" />
                      স্মার্ট সংক্ষিপ্ত প্রিভিউ (হরকত ও ওয়াকফ অক্ষুণ্ণ)
                    </span>
                    <span className="text-slate-500">
                      {wasTrimmed ? 'মাঝের অংশ বাদ দেওয়া হয়েছে' : 'টেক্সটটি ছোট হওয়ায় সম্পূর্ণ রাখা হবে'}
                    </span>
                  </div>
                  <p
                    dir="rtl"
                    className="text-lg sm:text-xl leading-[2] font-arabic text-slate-900 text-right"
                  >
                    {trimmedPreviewText}
                  </p>
                </div>
              )}
            </div>
          ) : (
            !error && (
              <div className="flex flex-col items-center justify-center h-40 text-slate-400 border border-dashed border-slate-300 rounded-xl bg-slate-50/50 p-4 text-center">
                <BookOpen className="w-7 h-7 mb-2 text-slate-300" />
                <p className="text-sm text-slate-500">
                  পারা/পৃষ্ঠা অথবা সূরা ও আয়াত নির্বাচন করে অনুসন্ধান বাটনে ক্লিক করুন
                </p>
              </div>
            )
          )}
        </main>

        {/* Footer */}
        <footer className="px-4 sm:px-6 py-3.5 border-t border-slate-200 flex flex-col-reverse sm:flex-row justify-end gap-2.5 bg-slate-50">
          <button
            onClick={onClose}
            className="w-full sm:w-auto px-5 py-2.5 text-sm font-medium bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg transition-colors"
          >
            বন্ধ করুন
          </button>
          <button
            onClick={handleUseData}
            disabled={!canConfirmSelection}
            className="w-full sm:w-auto px-5 py-2.5 text-sm font-semibold bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white rounded-lg transition-colors whitespace-nowrap"
          >
            নির্বাচিত আয়াত ব্যবহার করুন ({toBanglaDigits(confirmCount)})
          </button>
        </footer>
      </div>
    </div>
  );
};

export default QuranSearchTool;
