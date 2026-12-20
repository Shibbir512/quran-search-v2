import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Loader2, AlertCircle } from 'lucide-react';
import {
  fetchSurahVerses,
  getCachedSurahVerses,
  type SurahAyahText,
} from '../utils/quranApiService';
import { getSurahByNumber, toBanglaDigits } from '../utils/surahData';
import type { MushafDataset, MushafPage } from '../utils/mushafTypes';

interface MushafPageViewerProps {
  mushafDataset: MushafDataset;
  /** Print page number (or online page fallback) typed in the question */
  targetPage: number;
  highlightSurah?: number;
  highlightFromAyah?: number;
  highlightToAyah?: number;
  onClose?: () => void;
}

interface PageAyahBlock {
  key: string;
  surahNumber: number;
  ayahNumber: number;
  startLine: number;
  endLine: number;
  isHighlighted: boolean;
  isPartialFromPrev: boolean;
  continuesToNext: boolean;
}

export const MushafPageViewer: React.FC<MushafPageViewerProps> = ({
  mushafDataset,
  targetPage,
  highlightSurah,
  highlightFromAyah,
  highlightToAyah,
}) => {
  const [navPrintPage, setNavPrintPage] = useState<number | null>(null);
  const [surahTexts, setSurahTexts] = useState<Record<number, SurahAyahText[]>>({});
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Reset manual page navigation whenever the user switches question or edits page input
  useEffect(() => {
    setNavPrintPage(null);
  }, [targetPage, highlightSurah, highlightFromAyah]);

  // Resolve exact Mushaf page from the verified 15-line dataset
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

    // Fallback: locate the page containing highlightSurah:highlightFromAyah
    if (highlightSurah && highlightFromAyah) {
      const byVerse = pages.find((p) =>
        p.lines.some(
          (l) =>
            l.line_type === 'text' &&
            l.segments.some(
              (s) => s.surah_number === highlightSurah && s.ayah_number === highlightFromAyah
            )
        )
      );
      if (byVerse) return byVerse;
    }

    return undefined;
  }, [mushafDataset.pages, navPrintPage, targetPage, highlightSurah, highlightFromAyah]);

  // Collect ordered ayah blocks & unique surahs present on this exact page
  const { ayahBlocks, uniqueSurahs, lineHeaders } = useMemo(() => {
    if (!resolvedPage) {
      return {
        ayahBlocks: [] as PageAyahBlock[],
        uniqueSurahs: [] as number[],
        lineHeaders: [] as Array<{ lineNumber: number; type: string; surahNumber?: number }>,
      };
    }

    const blockMap = new Map<string, PageAyahBlock>();
    const orderedKeys: string[] = [];
    const surahSet = new Set<number>();
    const headers: Array<{ lineNumber: number; type: string; surahNumber?: number }> = [];

    for (const line of resolvedPage.lines) {
      if (line.line_type === 'surah_header' || line.line_type === 'bismillah') {
        const firstSegSurah = line.segments[0]?.surah_number;
        headers.push({
          lineNumber: line.line_number,
          type: line.line_type,
          surahNumber: firstSegSurah,
        });
        continue;
      }

      for (const seg of line.segments) {
        const key = `${seg.surah_number}:${seg.ayah_number}`;
        surahSet.add(seg.surah_number);
        const isHighlighted = Boolean(
          highlightSurah &&
            seg.surah_number === highlightSurah &&
            highlightFromAyah !== undefined &&
            highlightToAyah !== undefined &&
            seg.ayah_number >= highlightFromAyah &&
            seg.ayah_number <= highlightToAyah
        );

        const existing = blockMap.get(key);
        if (!existing) {
          blockMap.set(key, {
            key,
            surahNumber: seg.surah_number,
            ayahNumber: seg.ayah_number,
            startLine: line.line_number,
            endLine: line.line_number,
            isHighlighted,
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
      lineHeaders: headers,
    };
  }, [resolvedPage, highlightSurah, highlightFromAyah, highlightToAyah]);

  const surahKey = uniqueSurahs.join(',');

  // Fetch Indo-Pak Arabic text for all surahs on this page (stable key avoids stuck loading)
  useEffect(() => {
    const surahNums = surahKey
      ? surahKey.split(',').map((s) => Number(s)).filter((n) => Number.isFinite(n) && n > 0)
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
      .catch((err: any) => {
        if (!active) return;
        setErrorMsg(err?.message || 'কুরআনের এই পৃষ্ঠার আরবি টেক্সট লোড করা যায়নি।');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [surahKey]);

  const currentPrintPage = resolvedPage
    ? (resolvedPage.print_page ?? resolvedPage.page_number)
    : targetPage;

  const minPrintPage = useMemo(() => {
    if (mushafDataset.pages.length === 0) return 2;
    return Math.min(...mushafDataset.pages.map((p) => p.print_page ?? p.page_number));
  }, [mushafDataset.pages]);

  const maxPrintPage = useMemo(() => {
    if (mushafDataset.pages.length === 0) return 611;
    return Math.max(...mushafDataset.pages.map((p) => p.print_page ?? p.page_number));
  }, [mushafDataset.pages]);

  const surahNamesLabel = useMemo(() => {
    return uniqueSurahs
      .map((s) => getSurahByNumber(s)?.nameBn || `সূরা ${toBanglaDigits(s)}`)
      .join(' · ');
  }, [uniqueSurahs]);

  const getAyahArabic = (surahNum: number, ayahNum: number): string | null => {
    const list = surahTexts[surahNum] ?? getCachedSurahVerses(surahNum);
    if (!list) return null;
    return list.find((a) => a.ayah === ayahNum)?.arabic ?? null;
  };

  if (!resolvedPage) {
    return (
      <div className="h-full min-h-[260px] flex flex-col items-center justify-center p-6 rounded-xl border border-slate-200 bg-slate-50 text-center space-y-2">
        <AlertCircle className="w-6 h-6 text-amber-600" />
        <p className="text-sm font-semibold text-slate-800">
          পৃষ্ঠা {toBanglaDigits(targetPage || '?')} পাওয়া যায়নি
        </p>
        <p className="text-xs text-slate-500">
          সঠিক মুদ্রিত পৃষ্ঠা নম্বর (২–৬১১) অথবা সূরা ও আয়াত নম্বর লিখুন।
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-amber-200/80 bg-[#fffdf7] flex flex-col overflow-hidden h-full">
      {/* Mushaf Page Header */}
      <div className="px-3.5 py-2.5 bg-amber-50/90 border-b border-amber-200/80 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
            <BookOpen className="w-3.5 h-3.5 text-teal-800 flex-shrink-0" />
            <span className="truncate">{surahNamesLabel || '১৫-লাইন ইন্দোপাক মুসহাফ'}</span>
          </div>
          <p className="text-[11px] text-amber-900/80 tabular-nums mt-0.5">
            পারা {toBanglaDigits(resolvedPage.juz_number)} · মুদ্রিত পৃষ্ঠা{' '}
            <strong>{toBanglaDigits(currentPrintPage)}</strong> (অনলাইন{' '}
            {toBanglaDigits(resolvedPage.page_number)})
          </p>
        </div>

        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            disabled={currentPrintPage <= minPrintPage}
            onClick={() => setNavPrintPage(currentPrintPage - 1)}
            className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-semibold bg-white border border-amber-300 rounded-md text-amber-950 hover:bg-amber-100 disabled:opacity-40"
            title="আগের পৃষ্ঠা"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            আগের
          </button>
          <button
            type="button"
            disabled={currentPrintPage >= maxPrintPage}
            onClick={() => setNavPrintPage(currentPrintPage + 1)}
            className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-semibold bg-white border border-amber-300 rounded-md text-amber-950 hover:bg-amber-100 disabled:opacity-40"
            title="পরের পৃষ্ঠা"
          >
            পরের
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Highlight summary legend */}
      {highlightSurah && highlightFromAyah !== undefined && highlightToAyah !== undefined && (
        <div className="px-3.5 py-1.5 bg-teal-50/70 border-b border-teal-100 flex items-center justify-between gap-2 text-[11px] text-teal-900 tabular-nums">
          <span>
            নির্বাচিত প্রশ্ন:{' '}
            <strong>
              {getSurahByNumber(highlightSurah)?.nameBn || `সূরা ${toBanglaDigits(highlightSurah)}`}{' '}
              ({toBanglaDigits(highlightFromAyah)}–{toBanglaDigits(highlightToAyah)})
            </strong>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-teal-200 border border-teal-500 inline-block" />
            হাইলাইটকৃত
          </span>
        </div>
      )}

      {/* Ayahs on this exact page */}
      <div className="p-3.5 overflow-y-auto flex-1 space-y-2.5 max-h-[62vh]">
        {loading && (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-600">
            <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
            <span>এই পৃষ্ঠার আরবি আয়াত লোড হচ্ছে...</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {errorMsg}
          </div>
        )}

        {!loading &&
          ayahBlocks.map((block, idx) => {
            const prevBlock = idx > 0 ? ayahBlocks[idx - 1] : null;
            const showSurahBanner = !prevBlock || prevBlock.surahNumber !== block.surahNumber;
            const arabic = getAyahArabic(block.surahNumber, block.ayahNumber);
            const hasHeaderForSurah = lineHeaders.some(
              (h) => h.type === 'surah_header' && h.surahNumber === block.surahNumber
            );
            const lineLabel =
              block.startLine === block.endLine
                ? `লাইন ${toBanglaDigits(block.startLine)}`
                : `লাইন ${toBanglaDigits(block.startLine)}–${toBanglaDigits(block.endLine)}`;

            return (
              <div key={block.key} className="space-y-1.5">
                {showSurahBanner && (hasHeaderForSurah || block.ayahNumber === 1 || idx === 0) && (
                  <div className="text-center py-1 px-2 rounded-md bg-amber-100/70 border border-amber-200 text-[11px] font-bold text-amber-950">
                    {getSurahByNumber(block.surahNumber)?.nameBn ||
                      `সূরা ${toBanglaDigits(block.surahNumber)}`}
                  </div>
                )}

                <div
                  className={`rounded-lg px-3 py-2 border transition-colors ${
                    block.isHighlighted
                      ? 'bg-teal-50 border-teal-400 shadow-sm'
                      : 'bg-white border-amber-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1 text-[10px] tabular-nums">
                    <span
                      className={`font-semibold px-1.5 py-0.5 rounded ${
                        block.isHighlighted
                          ? 'bg-teal-700 text-white'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      আয়াত {toBanglaDigits(block.ayahNumber)}
                    </span>
                    <div className="flex items-center gap-1.5 text-slate-500">
                      {block.isPartialFromPrev && (
                        <span className="text-amber-700">(আগের পৃষ্ঠা থেকে চলমান)</span>
                      )}
                      {block.continuesToNext && (
                        <span className="text-amber-700">(পরের পৃষ্ঠায় চলমান)</span>
                      )}
                      <span className="font-medium bg-amber-50 border border-amber-200 text-amber-900 px-1.5 py-0.5 rounded">
                        {lineLabel}
                      </span>
                    </div>
                  </div>
                  <p
                    dir="rtl"
                    className="font-arabic text-lg leading-[2.1] text-slate-900 text-right"
                    style={{ letterSpacing: 0 }}
                  >
                    {arabic ?? 'লোড হচ্ছে...'}
                  </p>
                </div>
              </div>
            );
          })}

        {!loading && ayahBlocks.length === 0 && (
          <p className="text-center text-xs text-slate-500 py-8">
            এই পৃষ্ঠার লাইন-লেভেল আয়াত তথ্য পাওয়া যায়নি।
          </p>
        )}
      </div>

      {/* Footer note */}
      <div className="px-3.5 py-1.5 bg-amber-50/60 border-t border-amber-200/70 text-[10px] text-amber-900/80 flex items-center justify-between">
        <span>১৫-লাইন ইন্দোপাক ভেরিফাইড ম্যাপিং</span>
        <span className="tabular-nums">
          লাইন ১–১৫ · মোট {toBanglaDigits(ayahBlocks.length)} টি আয়াত অংশ
        </span>
      </div>
    </div>
  );
};

export default MushafPageViewer;
