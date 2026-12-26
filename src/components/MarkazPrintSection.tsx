import React, { useEffect, useMemo, useRef, useState } from 'react';
import { A5PrintBatch, QuestionPaperProps } from './QuestionPaperPrintView';
import { PrintPortal } from './PrintPortal';
import { TANJIM_LOGO_DATA_URI, waitForPrintAssets } from '../utils/printAssets';
import { validatePapersBeforePrint } from '../../utils/printValidation';
import type { BatchPdfProgress } from '../../utils/batchPdfService';
import { orderSavedPapersForPrint } from '../../utils/paperAntiCluster';

export type DivisionKey =
  | 'p10_b1'
  | 'p10_b2'
  | 'p10_b3'
  | 'p20_12'
  | 'p20_23'
  | 'p20_13'
  | 'p30';

export interface GeneratedExamPaper extends QuestionPaperProps {
  id: string;
  serialNo: number;
  markazId: string;
  markaz: string;
  division: DivisionKey;
  batchNo?: number;
  isPrinted?: boolean;
}

interface MarkazPrintSectionProps {
  allPapers: GeneratedExamPaper[];
  onExportPdf?: (
    papers: GeneratedExamPaper[],
    onProgress: (done: number, total: number) => void
  ) => Promise<BatchPdfProgress | void>;
  onMarkAsPrinted?: (paperIds: string[]) => void;
}

const DIVISION_META: Record<
  DivisionKey,
  { order: number; label: string }
> = {
  p10_b1: { order: 1, label: '১০ পারা — পারা গ্রুপ: ১–১০' },
  p10_b2: { order: 2, label: '১০ পারা — পারা গ্রুপ: ১১–২০' },
  p10_b3: { order: 3, label: '১০ পারা — পারা গ্রুপ: ২১–৩০' },
  p20_12: { order: 4, label: '২০ পারা — পারা গ্রুপ: ১–২০' },
  p20_23: { order: 5, label: '২০ পারা — পারা গ্রুপ: ১১–৩০' },
  p20_13: { order: 6, label: '২০ পারা — পারা গ্রুপ: ১–১০ ও ২১–৩০' },
  p30: { order: 7, label: '৩০ পারা — পূর্ণ কুরআন (প্রযোজ্য নয়)' },
};

const ALL_MARKAZES_ID = '__ALL__';

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
const toBn = (val: string | number) =>
  String(val).replace(/\d/g, (d) => BN_DIGITS[Number(d)]);

function GroupCheckbox({
  checked,
  indeterminate,
  onChange,
}: {
  checked: boolean;
  indeterminate: boolean;
  onChange: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      className="h-4 w-4 cursor-pointer accent-[#0F5C7A]"
    />
  );
}

export const MarkazPrintSection: React.FC<MarkazPrintSectionProps> = ({
  allPapers,
  onExportPdf,
  onMarkAsPrinted,
}) => {
  // ১. সব মারকাযের তালিকা ও মোট প্রশ্ন সংখ্যা বের করা
  const markazList = useMemo(() => {
    const map = new Map<string, { markazId: string; name: string; count: number }>();
    for (const p of allPapers) {
      const key = p.markazId || p.markaz;
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, { markazId: key, name: p.markaz, count: 1 });
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'bn')
    );
  }, [allPapers]);

  const [selectedMarkazId, setSelectedMarkazId] = useState<string>(
    markazList[0]?.markazId ?? ''
  );
  const [filterMode, setFilterMode] = useState<'all' | 'unprinted' | 'printed'>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [printQueue, setPrintQueue] = useState<GeneratedExamPaper[]>([]);
  const [printError, setPrintError] = useState<string | null>(null);
  const [pdfProgress, setPdfProgress] = useState<{ done: number; total: number } | null>(null);
  const [printChunkSize, setPrintChunkSize] = useState<50 | 100>(50);
  const [shufflePrintOrder, setShufflePrintOrder] = useState<boolean>(true);
  const [printShuffleSeed, setPrintShuffleSeed] = useState<number>(20261226);
  const [pendingPrintChunks, setPendingPrintChunks] = useState<{
    label: string;
    chunks: GeneratedExamPaper[][];
  } | null>(null);
  // C7: Explicit confirmation modal after window.print() closes (afterprint fires on Cancel too)
  const [confirmPrintedIds, setConfirmPrintedIds] = useState<string[] | null>(null);
  const printBatchRef = useRef<HTMLDivElement>(null);
  const afterPrintHandlerRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      if (afterPrintHandlerRef.current) {
        window.removeEventListener('afterprint', afterPrintHandlerRef.current);
        afterPrintHandlerRef.current = null;
      }
    };
  }, []);

  // প্রথমবার বা ডেটা লোড হলে ডিফল্ট মারকায সেট করা
  useEffect(() => {
    if (!selectedMarkazId && markazList.length > 0) {
      setSelectedMarkazId(markazList[0].markazId);
    }
  }, [markazList, selectedMarkazId]);

  // ২. নির্বাচিত মারকাযের (বা সকল মারকাযের) প্রশ্নগুলো ফিল্টার করা
  const markazPapers = useMemo(() => {
    return allPapers.filter((p) => {
      if (
        selectedMarkazId !== ALL_MARKAZES_ID &&
        (p.markazId || p.markaz) !== selectedMarkazId
      ) {
        return false;
      }
      if (filterMode === 'unprinted') return !p.isPrinted;
      if (filterMode === 'printed') return Boolean(p.isPrinted);
      return true;
    });
  }, [allPapers, selectedMarkazId, filterMode]);

  // সকল মারকাযের (বর্তমান ফিল্টার অনুযায়ী) সব প্রশ্নপত্র — মারকায -> ৭-বিভাগ -> সিরিয়াল ক্রমে
  const allMarkazesOrderedPapers = useMemo(() => {
    const filtered = allPapers.filter((p) => {
      if (filterMode === 'unprinted') return !p.isPrinted;
      if (filterMode === 'printed') return Boolean(p.isPrinted);
      return true;
    });
    const sorted = [...filtered].sort((a, b) => {
      const mDiff = a.markaz.localeCompare(b.markaz, 'bn');
      if (mDiff !== 0) return mDiff;
      const dDiff = DIVISION_META[a.division].order - DIVISION_META[b.division].order;
      if (dDiff !== 0) return dDiff;
      return a.serialNo - b.serialNo;
    });
    return shufflePrintOrder
      ? orderSavedPapersForPrint(sorted, printShuffleSeed)
      : sorted;
  }, [allPapers, filterMode, shufflePrintOrder, printShuffleSeed]);

  // ৩. পারা গ্রুপ অনুযায়ী ৭টি বিভাগের নির্ধারিত ক্রমে গ্রুপিং
  const groupedPapers = useMemo(() => {
    const map = new Map<DivisionKey, GeneratedExamPaper[]>();
    for (const p of markazPapers) {
      const arr = map.get(p.division) ?? [];
      arr.push(p);
      map.set(p.division, arr);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => DIVISION_META[a].order - DIVISION_META[b].order)
      .map(([division, papers]) => {
        const sorted = [...papers].sort((a, b) => {
          if (selectedMarkazId === ALL_MARKAZES_ID) {
            const mDiff = a.markaz.localeCompare(b.markaz, 'bn');
            if (mDiff !== 0) return mDiff;
          }
          return a.serialNo - b.serialNo;
        });
        return {
          division,
          label: DIVISION_META[division].label,
          papers: shufflePrintOrder
            ? orderSavedPapersForPrint(sorted, printShuffleSeed)
            : sorted,
        };
      });
  }, [markazPapers, selectedMarkazId, shufflePrintOrder, printShuffleSeed]);

  // মারকায বদলালে সিলেকশন রিসেট করা
  const handleMarkazChange = (newId: string) => {
    setSelectedMarkazId(newId);
    setSelectedIds(new Set());
  };

  // সিলেকশন হেল্পারসমূহ
  const allVisibleSelected =
    markazPapers.length > 0 &&
    markazPapers.every((p) => selectedIds.has(p.id));

  const toggleAllMarkaz = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(markazPapers.map((p) => p.id)));
    }
  };

  const toggleGroup = (papers: GeneratedExamPaper[]) => {
    const next = new Set(selectedIds);
    const allInGroup = papers.every((p) => next.has(p.id));
    for (const p of papers) {
      if (allInGroup) next.delete(p.id);
      else next.add(p.id);
    }
    setSelectedIds(next);
  };

  const toggleSingle = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const toggleExpand = (div: string) => {
    setExpandedGroups((prev) => ({ ...prev, [div]: !prev[div] }));
  };

  // নির্বাচিত প্রশ্নগুলো পারা গ্রুপের ক্রম বজায় রেখে বের করা
  const selectedOrderedPapers = useMemo(() => {
    return groupedPapers.flatMap((g) =>
      g.papers.filter((p) => selectedIds.has(p.id))
    );
  }, [groupedPapers, selectedIds]);

  const allOrderedPapers = useMemo(
    () => groupedPapers.flatMap((g) => g.papers),
    [groupedPapers]
  );

  const executeChunkPrint = (chunkPapers: GeneratedExamPaper[]) => {
    if (chunkPapers.length === 0) return;
    const prepared = chunkPapers.map((p) => ({
      ...p,
      logoUrl: p.logoUrl || TANJIM_LOGO_DATA_URI,
    }));
    setPrintQueue(prepared);

    if (afterPrintHandlerRef.current) {
      window.removeEventListener('afterprint', afterPrintHandlerRef.current);
      afterPrintHandlerRef.current = null;
    }

    const handleAfterPrint = () => {
      const targetIds = chunkPapers.map((p) => p.id);
      setPrintQueue([]);
      window.removeEventListener('afterprint', handleAfterPrint);
      afterPrintHandlerRef.current = null;
      // C7: NEVER auto-mark as printed inside afterprint; ask user explicitly
      setConfirmPrintedIds(targetIds);
    };
    afterPrintHandlerRef.current = handleAfterPrint;
    window.addEventListener('afterprint', handleAfterPrint);

    // DOM রেন্ডার, ফন্ট, সকল <img> ও AutoFitArabicLine সেটল হওয়া নিশ্চিত করে প্রিন্ট ডায়ালগ খোলা
    requestAnimationFrame(() => {
      waitForPrintAssets(printBatchRef.current).then(() => {
        if (afterPrintHandlerRef.current === handleAfterPrint) {
          window.print();
        }
      });
    });
  };

  // ৪. এক ক্লিকে নিরাপদ চাঙ্কভিত্তিক ব্রাউজার প্রিন্ট (A5 Landscape, 50/100 চাঙ্ক)
  const triggerDirectPrint = (targetPapers: GeneratedExamPaper[], label = 'প্রিন্ট') => {
    if (targetPapers.length === 0) return;
    const validation = validatePapersBeforePrint(targetPapers);
    if (!validation.valid) {
      setPrintError(validation.summaryBn);
      return;
    }
    setPrintError(null);

    if (targetPapers.length > printChunkSize) {
      const chunks: GeneratedExamPaper[][] = [];
      for (let i = 0; i < targetPapers.length; i += printChunkSize) {
        chunks.push(targetPapers.slice(i, i + printChunkSize));
      }
      setPendingPrintChunks({ label, chunks });
      return;
    }

    setPendingPrintChunks(null);
    executeChunkPrint(targetPapers);
  };

  // ৫. এক ক্লিকে ব্যাচ PDF ডাউনলোড — status === 'completed' হলেই কেবল "প্রিন্ট সম্পন্ন" মার্ক হবে
  const triggerPdfDownload = async (targetPapers: GeneratedExamPaper[]) => {
    if (!onExportPdf || targetPapers.length === 0) return;
    const validation = validatePapersBeforePrint(targetPapers);
    if (!validation.valid) {
      setPrintError(validation.summaryBn);
      return;
    }
    setPrintError(null);
    setPdfProgress({ done: 0, total: targetPapers.length });
    try {
      const result = await onExportPdf(targetPapers, (done, total) => {
        setPdfProgress({ done, total });
      });
      if (result && result.status !== 'completed') {
        if (result.status === 'error' && result.errorMessage) {
          setPrintError(result.errorMessage);
        }
        return;
      }
      if (onMarkAsPrinted) {
        onMarkAsPrinted(targetPapers.map((p) => p.id));
      }
    } finally {
      setPdfProgress(null);
    }
  };

  return (
    <div style={{ fontFamily: "'Noto Sans Bengali', sans-serif" }}>
      {/* প্রিন্ট কন্ট্রোল প্যানেল — প্রিন্টের সময় স্বয়ংক্রিয়ভাবে লুকাবে */}
      <section className="no-print mx-auto max-w-5xl space-y-5 p-5">
        {printError && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
          >
            <span>{printError}</span>
            <button
              type="button"
              onClick={() => setPrintError(null)}
              className="whitespace-nowrap text-xs font-semibold text-red-700 hover:underline"
            >
              বন্ধ করুন
            </button>
          </div>
        )}
        {pendingPrintChunks && (
          <div className="rounded-xl border border-sky-200 bg-sky-50 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-sky-900">
                নিরাপদ চাঙ্ক প্রিন্ট — {pendingPrintChunks.label} ({toBn(pendingPrintChunks.chunks.length)}টি চাঙ্ক, প্রতি চাঙ্কে সর্বোচ্চ {toBn(printChunkSize)}টি)
              </p>
              <button
                type="button"
                onClick={() => setPendingPrintChunks(null)}
                className="text-xs font-semibold text-sky-800 hover:underline"
              >
                বন্ধ করুন
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {pendingPrintChunks.chunks.map((chunk, idx) => {
                const startNum = idx * printChunkSize + 1;
                const endNum = startNum + chunk.length - 1;
                return (
                  <button
                    key={`chunk_${idx}_${startNum}`}
                    type="button"
                    onClick={() => executeChunkPrint(chunk)}
                    className="rounded-lg border border-sky-300 bg-white px-3 py-1.5 text-xs font-semibold text-sky-900 hover:bg-sky-700 hover:text-white transition"
                  >
                    চাঙ্ক {toBn(idx + 1)} প্রিন্ট ({toBn(startNum)}–{toBn(endNum)})
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {/* শীর্ষ বার: মারকায সিলেক্টর + প্রিন্ট অ্যাকশন বাটন */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="flex-1">
              <label className="mb-1.5 block text-sm font-semibold text-slate-700">
                মারকায নির্বাচন করুন
              </label>
              <select
                value={selectedMarkazId}
                onChange={(e) => handleMarkazChange(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F5C7A] focus:outline-none"
              >
                {markazList.length === 0 && (
                  <option value="">কোনো জেনারেটেড প্রশ্নপত্র পাওয়া যায়নি</option>
                )}
                {markazList.length > 1 && (
                  <option value={ALL_MARKAZES_ID}>
                    সকল মারকায (একসাথে — {toBn(allPapers.length)}টি প্রশ্ন)
                  </option>
                )}
                {markazList.map((m) => (
                  <option key={m.markazId} value={m.markazId}>
                    {m.name} ({toBn(m.count)}টি প্রশ্ন)
                  </option>
                ))}
              </select>
            </div>

            {/* ফিল্টার: সব / বাকি / সম্পন্ন */}
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 text-xs">
              {(
                [
                  ['all', 'সবগুলো'],
                  ['unprinted', 'প্রিন্ট বাকি'],
                  ['printed', 'প্রিন্ট সম্পন্ন'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFilterMode(mode)}
                  className={`rounded-md px-3 py-1.5 font-medium transition ${
                    filterMode === mode
                      ? 'bg-[#0F5C7A] text-white'
                      : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* অ্যান্টি-ক্লাস্টার প্রিন্ট শাফেল অপশন */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
            <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-800">
              <input
                type="checkbox"
                checked={shufflePrintOrder}
                onChange={(e) => setShufflePrintOrder(e.target.checked)}
                className="h-4 w-4 cursor-pointer accent-[#0F5C7A]"
              />
              <span>প্রিন্টের ক্রম এলোমেলো করুন (অ্যান্টি-ক্লাস্টার)</span>
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-slate-500">
                প্রতিটি মারকায ও পারা গ্রুপের ভেতরে আলাদাভাবে ক্রম সাজাবে — মারকায মিশবে না
              </span>
              <button
                type="button"
                disabled={!shufflePrintOrder}
                onClick={() => setPrintShuffleSeed((s) => ((s + 0x9e3779b9) >>> 0) || 1)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                নতুন ক্রম
              </button>
            </div>
          </div>

          {/* অ্যাকশন বাটন সারি */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-800">
              <GroupCheckbox
                checked={allVisibleSelected}
                indeterminate={selectedIds.size > 0 && !allVisibleSelected}
                onChange={toggleAllMarkaz}
              />
              <span>
                সব নির্বাচন করুন ({toBn(selectedOrderedPapers.length)} /{' '}
                {toBn(allOrderedPapers.length)} টি নির্বাচিত)
              </span>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="প্রিন্ট চাঙ্ক সাইজ"
                value={printChunkSize}
                onChange={(e) => setPrintChunkSize(Number(e.target.value) === 100 ? 100 : 50)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700"
              >
                <option value={50}>৫০টি / চাঙ্ক</option>
                <option value={100}>১০০টি / চাঙ্ক</option>
              </select>

              {markazList.length > 1 && selectedMarkazId !== ALL_MARKAZES_ID && (
                <button
                  type="button"
                  disabled={allMarkazesOrderedPapers.length === 0 || pdfProgress !== null}
                  onClick={() => triggerDirectPrint(allMarkazesOrderedPapers, 'সকল মারকায')}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40"
                >
                  সকল মারকায একসাথে প্রিন্ট ({toBn(allMarkazesOrderedPapers.length)}টি)
                </button>
              )}

              <button
                type="button"
                disabled={allOrderedPapers.length === 0 || pdfProgress !== null}
                onClick={() => triggerDirectPrint(allOrderedPapers)}
                className="rounded-lg bg-[#0F5C7A] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#0c4a63] disabled:opacity-40"
              >
                {selectedMarkazId === ALL_MARKAZES_ID
                  ? `সকল মারকায প্রিন্ট (${toBn(allOrderedPapers.length)}টি)`
                  : `সবগুলো প্রিন্ট (${toBn(allOrderedPapers.length)}টি)`}
              </button>

              <button
                type="button"
                disabled={selectedOrderedPapers.length === 0 || pdfProgress !== null}
                onClick={() => triggerDirectPrint(selectedOrderedPapers)}
                className="rounded-lg bg-[#14B8A6] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#0d9488] disabled:opacity-40"
              >
                নির্বাচিতগুলো প্রিন্ট ({toBn(selectedOrderedPapers.length)}টি)
              </button>

              {onExportPdf && (
                <button
                  type="button"
                  disabled={
                    (selectedOrderedPapers.length === 0 &&
                      allOrderedPapers.length === 0) ||
                    pdfProgress !== null
                  }
                  onClick={() =>
                    triggerPdfDownload(
                      selectedOrderedPapers.length > 0
                        ? selectedOrderedPapers
                        : allOrderedPapers
                    )
                  }
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 disabled:opacity-40"
                >
                  {pdfProgress
                    ? `PDF তৈরি হচ্ছে (${toBn(pdfProgress.done)}/${toBn(
                        pdfProgress.total
                      )})...`
                    : selectedOrderedPapers.length > 0
                    ? `নির্বাচিত PDF (${toBn(selectedOrderedPapers.length)}টি)`
                    : `সবগুলো PDF (${toBn(allOrderedPapers.length)}টি)`}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* পারা গ্রুপ অনুযায়ী প্রশ্নের তালিকা */}
        {groupedPapers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-10 text-center text-sm text-slate-500">
            এই মারকায ও ফিল্টারে কোনো প্রশ্নপত্র নেই।
          </div>
        ) : (
          <div className="space-y-3">
            {groupedPapers.map(({ division, label, papers }) => {
              const selectedInGroup = papers.filter((p) =>
                selectedIds.has(p.id)
              ).length;
              const isAllGroup = selectedInGroup === papers.length;
              const isSomeGroup = selectedInGroup > 0 && !isAllGroup;
              const isOpen = Boolean(expandedGroups[division]);

              return (
                <div
                  key={division}
                  className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
                >
                  {/* গ্রুপ হেডার */}
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-4 py-3">
                    <div className="flex items-center gap-3">
                      <GroupCheckbox
                        checked={isAllGroup}
                        indeterminate={isSomeGroup}
                        onChange={() => toggleGroup(papers)}
                      />
                      <button
                        type="button"
                        onClick={() => toggleExpand(division)}
                        className="text-left"
                      >
                        <div className="text-sm font-bold text-slate-900">
                          {label}
                        </div>
                        <div className="text-xs text-slate-500">
                          মোট {toBn(papers.length)}টি প্রশ্নপত্র • নির্বাচিত{' '}
                          {toBn(selectedInGroup)}টি
                        </div>
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => triggerDirectPrint(papers)}
                        className="rounded-md border border-[#0F5C7A] px-3 py-1 text-xs font-semibold text-[#0F5C7A] hover:bg-[#0F5C7A] hover:text-white"
                      >
                        এই গ্রুপ প্রিন্ট ({toBn(papers.length)})
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleExpand(division)}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        {isOpen ? 'সংকুচিত করুন ▲' : 'প্রশ্ন দেখুন ▼'}
                      </button>
                    </div>
                  </div>

                  {/* গ্রুপের ভেতরের প্রশ্নগুলোর তালিকা */}
                  {isOpen && (
                    <div className="divide-y divide-slate-100 px-4">
                      {papers.map((paper) => {
                        const checked = selectedIds.has(paper.id);
                        return (
                          <label
                            key={paper.id}
                            className="flex cursor-pointer flex-wrap items-center justify-between gap-2 py-2.5 text-sm hover:bg-slate-50/80"
                          >
                            <div className="flex items-center gap-3">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSingle(paper.id)}
                                className="h-4 w-4 accent-[#0F5C7A]"
                              />
                              <span className="font-semibold text-slate-800">
                                প্রশ্নপত্র #{toBn(paper.serialNo)}
                              </span>
                              {selectedMarkazId === ALL_MARKAZES_ID && (
                                <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                                  {paper.markaz}
                                </span>
                              )}
                              <span className="text-xs text-slate-500">
                                (পৃষ্ঠা:{' '}
                                {paper.questions
                                  .map((q) => toBn(q.pageNo))
                                  .join(', ')}
                                )
                              </span>
                            </div>

                            <div className="flex items-center gap-2">
                              {paper.isPrinted && (
                                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                                  প্রিন্ট সম্পন্ন
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  triggerDirectPrint([paper]);
                                }}
                                className="rounded border border-slate-300 px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-100"
                              >
                                একক প্রিন্ট
                              </button>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* কেবল প্রিন্টের জন্য document.body Portal-এ A5 সাদাকালো কন্টেইনার (অফ-স্ক্রিন ২১০মিমি প্রস্থে থাকে যাতে AutoFitArabicLine সঠিক মাপ নেয়) */}
      <PrintPortal active={printQueue.length > 0} containerRef={printBatchRef}>
        <A5PrintBatch papers={printQueue} />
      </PrintPortal>

      {/* C7: Explicit print completion confirmation dialog */}
      {confirmPrintedIds && confirmPrintedIds.length > 0 && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-print-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4">
            <h3 id="confirm-print-title" className="text-base font-bold text-slate-900">
              সব কপি কি সঠিকভাবে ছাপা হয়েছে?
            </h3>
            <p className="text-sm text-slate-600">
              মোট {toBn(confirmPrintedIds.length)}টি প্রশ্নপত্রের প্রিন্ট ডায়ালগ বন্ধ হয়েছে।
              প্রিন্ট বাতিল হয়ে থাকলে &ldquo;না&rdquo; নির্বাচন করুন — এতে &ldquo;প্রিন্ট সম্পন্ন&rdquo; হিসেবে চিহ্নিত হবে না।
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmPrintedIds(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                না
              </button>
              <button
                type="button"
                onClick={() => {
                  const ids = confirmPrintedIds;
                  setConfirmPrintedIds(null);
                  onMarkAsPrinted?.(ids);
                }}
                className="rounded-lg bg-[#0F5C7A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0c4a63]"
              >
                হ্যাঁ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};