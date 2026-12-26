import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileDown,
  FlaskConical,
  Loader2,
  Pause,
  Play,
  Printer,
  Square,
  X,
} from 'lucide-react';
import type { PrintablePaperLike } from './PaperSheetContent';
import { A5PrintBatch } from '../src/components/QuestionPaperPrintView';
import { PrintPortal } from '../src/components/PrintPortal';
import { waitForPrintAssets } from '../src/utils/printAssets';
import { toQuestionPaperProps } from '../utils/paperPrintAdapter';
import { validatePapersBeforePrint } from '../utils/printValidation';
import type { PaperInput } from '../utils/questionService';
import {
  buildPdfExportChunks,
  exportPdfChunksSequentially,
  type BatchChunkMode,
  type BatchPdfProgress,
} from '../utils/batchPdfService';
import { toBanglaDigits } from '../utils/surahData';
import { orderSavedPapersForPrint } from '../utils/paperAntiCluster';

interface BatchPdfModalProps {
  papers: Array<PrintablePaperLike | PaperInput>;
  onClose: () => void;
  onExportComplete?: (exportedPapers: Array<PrintablePaperLike | PaperInput>) => void;
}

const BatchPdfModal: React.FC<BatchPdfModalProps> = ({
  papers,
  onClose,
  onExportComplete,
}) => {
  const [filterMarkaz, setFilterMarkaz] = useState('');
  const [filterMadrasa, setFilterMadrasa] = useState('');
  const [filterMarhala, setFilterMarhala] = useState('');
  const [filterParaGroup, setFilterParaGroup] = useState('');
  const [copiesPerPaper, setCopiesPerPaper] = useState<number>(1);
  const [chunkMode, setChunkMode] = useState<BatchChunkMode>('fixed');
  const [chunkSize, setChunkSize] = useState<number>(100);
  const [selectedPrintChunkIdx, setSelectedPrintChunkIdx] = useState<number>(0);
  const [shufflePrintOrder, setShufflePrintOrder] = useState<boolean>(true);
  const [printShuffleSeed, setPrintShuffleSeed] = useState<number>(20261226);

  const [progress, setProgress] = useState<BatchPdfProgress | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [activeBrowserPrintChunk, setActiveBrowserPrintChunk] = useState<number | null>(null);

  const pauseRef = useRef(false);
  const cancelRef = useRef(false);
  const prevTitleRef = useRef<string | null>(null);
  const afterPrintRef = useRef<(() => void) | null>(null);
  const printAreaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      if (afterPrintRef.current) {
        window.removeEventListener('afterprint', afterPrintRef.current);
        afterPrintRef.current = null;
      }
      if (prevTitleRef.current !== null) {
        document.title = prevTitleRef.current;
        prevTitleRef.current = null;
      }
    };
  }, []);

  const markazOptions = useMemo(
    () => Array.from(new Set(papers.map((p) => p.markaz).filter(Boolean))),
    [papers]
  );
  const madrasaOptions = useMemo(
    () =>
      Array.from(
        new Set(
          papers
            .filter((p) => !filterMarkaz || p.markaz === filterMarkaz)
            .map((p) => p.madrasaName || p.madrasa)
            .filter(Boolean)
        )
      ),
    [papers, filterMarkaz]
  );
  const marhalaOptions = useMemo(
    () => Array.from(new Set(papers.map((p) => p.marhala).filter(Boolean))),
    [papers]
  );
  const paraGroupOptions = useMemo(
    () =>
      Array.from(
        new Set(
          papers
            .filter((p) => !filterMarhala || p.marhala === filterMarhala)
            .map((p) => p.paraGroup)
            .filter(Boolean)
        )
      ),
    [papers, filterMarhala]
  );

  const filteredPapers = useMemo(() => {
    const matched = papers.filter(
      (p) =>
        (!filterMarkaz || p.markaz === filterMarkaz) &&
        (!filterMadrasa || (p.madrasaName || p.madrasa) === filterMadrasa) &&
        (!filterMarhala || p.marhala === filterMarhala) &&
        (!filterParaGroup || p.paraGroup === filterParaGroup)
    );
    const ordered = shufflePrintOrder
      ? orderSavedPapersForPrint(matched, printShuffleSeed)
      : matched;
    const safeCopies = Math.max(1, Math.min(200, Math.floor(copiesPerPaper || 1)));
    if (safeCopies === 1) return ordered;
    const expanded: Array<PrintablePaperLike | PaperInput> = [];
    for (const p of ordered) {
      for (let c = 0; c < safeCopies; c++) {
        expanded.push({
          ...p,
          id: `${'id' in p && p.id ? p.id : 'paper'}_copy_${c + 1}`,
        });
      }
    }
    return expanded;
  }, [
    papers,
    filterMarkaz,
    filterMadrasa,
    filterMarhala,
    filterParaGroup,
    copiesPerPaper,
    shufflePrintOrder,
    printShuffleSeed,
  ]);

  const exportChunks = useMemo(
    () =>
      buildPdfExportChunks(filteredPapers, {
        mode: chunkMode,
        chunkSize,
        filePrefix: 'Quran_Exam_Batch',
      }),
    [filteredPapers, chunkMode, chunkSize]
  );

  const runPdfExport = async (chunksToRun: typeof exportChunks, notifyComplete = false) => {
    if (chunksToRun.length === 0) return;
    pauseRef.current = false;
    cancelRef.current = false;
    setIsPaused(false);
    setIsExporting(true);

    try {
      const result = await exportPdfChunksSequentially(chunksToRun, {
        onProgress: (p) => setProgress(p),
        shouldPause: () => pauseRef.current,
        shouldCancel: () => cancelRef.current,
      });
      // Mark as exported ONLY when PDF export actually finishes with status === 'completed'
      if (notifyComplete && result.status === 'completed' && onExportComplete) {
        onExportComplete(chunksToRun.flatMap((c) => c.papers));
      }
    } finally {
      setIsExporting(false);
      setIsPaused(false);
    }
  };

  const handleTestSample5 = () => {
    const sample5 = filteredPapers.slice(0, 5);
    if (sample5.length === 0) return;
    const testChunks = [
      {
        chunkIndex: 0,
        fileName: `Quran_Exam_Test_Sample_${sample5.length}_Papers.pdf`,
        label: `নমুনা টেস্ট (${toBanglaDigits(sample5.length)}টি)`,
        papers: sample5,
      },
    ];
    void runPdfExport(testChunks);
  };

  const closeChunkPreview = () => {
    if (afterPrintRef.current) {
      window.removeEventListener('afterprint', afterPrintRef.current);
      afterPrintRef.current = null;
    }
    if (prevTitleRef.current !== null) {
      document.title = prevTitleRef.current;
      prevTitleRef.current = null;
    }
    setActiveBrowserPrintChunk(null);
  };

  const handleBrowserPrintChunk = () => {
    const chosen = exportChunks[selectedPrintChunkIdx];
    if (!chosen) return;
    const validation = validatePapersBeforePrint(chosen.papers);
    if (!validation.valid) {
      setProgress({
        status: 'error',
        currentChunk: 0,
        totalChunks: exportChunks.length,
        currentPaperInChunk: 0,
        chunkTotalPapers: chosen.papers.length,
        overallCompleted: 0,
        overallTotal: chosen.papers.length,
        currentFileName: chosen.fileName,
        exportedFiles: [],
        errorMessage: validation.summaryBn,
      });
      return;
    }

    if (prevTitleRef.current === null) {
      prevTitleRef.current = document.title;
    }
    document.title = chosen.fileName.replace(/\.pdf$/i, '');
    setActiveBrowserPrintChunk(selectedPrintChunkIdx);

    if (afterPrintRef.current) {
      window.removeEventListener('afterprint', afterPrintRef.current);
    }
    const cleanup = () => closeChunkPreview();
    afterPrintRef.current = cleanup;
    window.addEventListener('afterprint', cleanup);

    requestAnimationFrame(() => {
      waitForPrintAssets(printAreaRef.current).then(() => {
        if (afterPrintRef.current === cleanup) {
          window.print();
        }
      });
    });
  };

  const percent = progress
    ? Math.round((progress.overallCompleted / Math.max(1, progress.overallTotal)) * 100)
    : 0;

  // Dedicated print-only DOM for a single safe chunk (never mounts all 3,000 papers)
  if (activeBrowserPrintChunk !== null && exportChunks[activeBrowserPrintChunk]) {
    const chunk = exportChunks[activeBrowserPrintChunk];
    return (
      <div className="fixed inset-0 bg-white z-50 overflow-y-auto print:static print:overflow-visible">
        <div className="no-print sticky top-0 bg-slate-900 text-white px-4 py-3 flex items-center justify-between gap-3">
          <p className="text-sm font-medium">
            প্রিন্ট প্রিভিউ: {chunk.label} ({toBanglaDigits(chunk.papers.length)}টি প্রশ্নপত্র)
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold px-3 py-1.5 rounded-lg"
            >
              <Printer className="w-4 h-4" />
              <span>আবার প্রিন্ট করুন</span>
            </button>
            <button
              type="button"
              onClick={closeChunkPreview}
              className="bg-slate-700 hover:bg-slate-600 text-white text-xs font-semibold px-3 py-1.5 rounded-lg"
            >
              বন্ধ করুন
            </button>
          </div>
        </div>

        <div className="no-print overflow-x-auto p-4 sm:p-6">
          <A5PrintBatch papers={chunk.papers.map(toQuestionPaperProps)} />
        </div>
        <PrintPortal active={true} containerRef={printAreaRef}>
          <A5PrintBatch papers={chunk.papers.map(toQuestionPaperProps)} />
        </PrintPortal>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px] flex justify-center items-end sm:items-center p-0 sm:p-4 z-50 no-print">
      <div className="bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <header className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              ব্যাচ PDF এক্সপোর্ট ও প্রিন্ট (ক্র্যাশ-প্রুফ চাঙ্ক মোড)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              মোট {toBanglaDigits(filteredPapers.length)} টি প্রশ্নপত্র · একসাথে শুধু ১টি রেন্ডার করে নিরাপদ PDF তৈরি হয়
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            className="p-1.5 text-slate-400 hover:text-slate-700 disabled:opacity-40 rounded-lg"
            aria-label="বন্ধ করুন"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        <main className="p-5 flex-1 overflow-y-auto space-y-5">
          {/* Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                জোন (থানা)
              </label>
              <select
                value={filterMarkaz}
                onChange={(e) => {
                  setFilterMarkaz(e.target.value);
                  setFilterMadrasa('');
                  setSelectedPrintChunkIdx(0);
                }}
                disabled={isExporting}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="">সকল জোন ({toBanglaDigits(papers.length)}টি)</option>
                {markazOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                মারকায
              </label>
              <select
                value={filterMadrasa}
                onChange={(e) => {
                  setFilterMadrasa(e.target.value);
                  setSelectedPrintChunkIdx(0);
                }}
                disabled={isExporting}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="">সকল মারকায</option>
                {madrasaOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                মারহালা
              </label>
              <select
                value={filterMarhala}
                onChange={(e) => {
                  setFilterMarhala(e.target.value);
                  setFilterParaGroup('');
                  setSelectedPrintChunkIdx(0);
                }}
                disabled={isExporting}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="">সকল মারহালা</option>
                {marhalaOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                পাড়া গ্রুপ
              </label>
              <select
                value={filterParaGroup}
                onChange={(e) => {
                  setFilterParaGroup(e.target.value);
                  setSelectedPrintChunkIdx(0);
                }}
                disabled={isExporting}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="">সকল পাড়া গ্রুপ</option>
                {paraGroupOptions.map((pg) => (
                  <option key={pg} value={pg}>
                    {pg}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                প্রতি সেটে কপি সংখ্যা
              </label>
              <input
                type="number"
                min={1}
                max={200}
                value={copiesPerPaper}
                onChange={(e) => {
                  setCopiesPerPaper(Math.max(1, Math.min(200, Number(e.target.value) || 1)));
                  setSelectedPrintChunkIdx(0);
                }}
                disabled={isExporting}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
          </div>

          {/* Chunk Configuration */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  গ্রুপিং / চাঙ্ক পদ্ধতি
                </label>
                <select
                  value={chunkMode}
                  onChange={(e) => {
                    setChunkMode(e.target.value as BatchChunkMode);
                    setSelectedPrintChunkIdx(0);
                  }}
                  disabled={isExporting}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                >
                  <option value="fixed">নির্দিষ্ট সংখ্যা অনুযায়ী চাঙ্ক (Batch)</option>
                  <option value="by_markaz">জোন (থানা) অনুযায়ী আলাদা PDF</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  প্রতি PDF ফাইলে সর্বোচ্চ প্রশ্নপত্র
                </label>
                <select
                  value={chunkSize}
                  onChange={(e) => {
                    setChunkSize(Number(e.target.value));
                    setSelectedPrintChunkIdx(0);
                  }}
                  disabled={isExporting}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                >
                  <option value={50}>৫০টি / PDF (সবচেয়ে নিরাপদ)</option>
                  <option value={100}>১০০টি / PDF</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
              <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={shufflePrintOrder}
                  onChange={(e) => {
                    setShufflePrintOrder(e.target.checked);
                    setSelectedPrintChunkIdx(0);
                  }}
                  disabled={isExporting}
                  className="h-4 w-4 cursor-pointer accent-teal-700"
                />
                <span>প্রিন্টের ক্রম এলোমেলো করুন (অ্যান্টি-ক্লাস্টার)</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-slate-500">
                  প্রতিটি মারকায ও পারা গ্রুপের ভেতরে আলাদাভাবে ক্রম সাজাবে — মারকায মিশবে না
                </span>
                <button
                  type="button"
                  disabled={isExporting || !shufflePrintOrder}
                  onClick={() => {
                    setPrintShuffleSeed((s) => ((s + 0x9e3779b9) >>> 0) || 1);
                    setSelectedPrintChunkIdx(0);
                  }}
                  className="rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                >
                  নতুন ক্রম
                </button>
              </div>
            </div>

            {exportChunks.length > 0 && (
              <div className="text-xs text-slate-600 space-y-1 pt-1">
                <p className="font-semibold text-slate-800 tabular-nums">
                  মোট {toBanglaDigits(exportChunks.length)} টি PDF ফাইল তৈরি হবে:
                </p>
                <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                  {exportChunks.slice(0, 12).map((c) => (
                    <span
                      key={c.fileName}
                      className="bg-white border border-slate-200 px-2 py-0.5 rounded text-[11px] font-mono text-slate-700"
                    >
                      {c.fileName} ({toBanglaDigits(c.papers.length)})
                    </span>
                  ))}
                  {exportChunks.length > 12 && (
                    <span className="text-[11px] text-slate-500 py-0.5">
                      ... আরও {toBanglaDigits(exportChunks.length - 12)} টি ফাইল
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Quick Test Export + Full Batch Export Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleTestSample5}
              disabled={isExporting || filteredPapers.length === 0}
              className="flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-sky-800 bg-sky-50 hover:bg-sky-100 disabled:opacity-40 border border-sky-200 rounded-xl transition-colors"
            >
              <FlaskConical className="w-4 h-4" />
              <span>
                টেস্ট এক্সপোর্ট ({toBanglaDigits(Math.min(5, filteredPapers.length))}টি নমুনা PDF)
              </span>
            </button>

            <button
              type="button"
              onClick={() => void runPdfExport(exportChunks, true)}
              disabled={isExporting || exportChunks.length === 0}
              className="flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded-xl transition-colors"
            >
              {isExporting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileDown className="w-4 h-4" />
              )}
              <span>
                সব চাঙ্ক PDF ডাউনলোড ({toBanglaDigits(exportChunks.length)} ফাইল)
              </span>
            </button>
          </div>

          {/* Live PDF Progress Bar */}
          {progress && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold tabular-nums">
                <span className="text-slate-800">
                  {progress.status === 'completed'
                    ? 'সব PDF ফাইল সফলভাবে তৈরি হয়েছে!'
                    : progress.status === 'cancelled'
                    ? 'এক্সপোর্ট বাতিল করা হয়েছে।'
                    : progress.status === 'error'
                    ? `ত্রুটি: ${progress.errorMessage}`
                    : `Exporting chunk ${progress.currentChunk}/${progress.totalChunks} — Paper ${progress.currentPaperInChunk}/${progress.chunkTotalPapers}`}
                </span>
                <span className="text-teal-700">{toBanglaDigits(percent)}%</span>
              </div>

              <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    progress.status === 'error'
                      ? 'bg-red-600'
                      : progress.status === 'completed'
                      ? 'bg-emerald-600'
                      : 'bg-teal-600'
                  }`}
                  style={{ width: `${percent}%` }}
                />
              </div>

              {progress.currentFileName && progress.status !== 'completed' && (
                <p className="text-[11px] font-mono text-slate-500 truncate">
                  {progress.currentFileName}
                </p>
              )}

              {isExporting && (
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !isPaused;
                      pauseRef.current = next;
                      setIsPaused(next);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100"
                  >
                    {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                    <span>{isPaused ? 'চালিয়ে যান' : 'বিরতি'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      cancelRef.current = true;
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-lg bg-red-50 text-red-700 border border-red-200 hover:bg-red-100"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>বাতিল</span>
                  </button>
                </div>
              )}

              {progress.exportedFiles.length > 0 && (
                <div className="pt-2 border-t border-slate-100 space-y-1 max-h-28 overflow-y-auto">
                  {progress.exportedFiles.map((f) => (
                    <div key={f} className="flex items-center gap-1.5 text-xs text-emerald-800">
                      <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" />
                      <span className="font-mono truncate">{f}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Vector Native Print (1 Safe Chunk at a time) */}
          {exportChunks.length > 0 && (
            <div className="border-t border-slate-200 pt-4 space-y-2.5">
              <p className="text-xs font-semibold text-slate-800">
                বিকল্প: সরাসরি ব্রাউজার ভেক্টর প্রিন্ট (একবারে ১টি নিরাপদ চাঙ্ক)
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={Math.min(selectedPrintChunkIdx, exportChunks.length - 1)}
                  onChange={(e) => setSelectedPrintChunkIdx(Number(e.target.value))}
                  disabled={isExporting}
                  className="flex-1 px-3 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg"
                >
                  {exportChunks.map((c, idx) => (
                    <option key={c.fileName} value={idx}>
                      চাঙ্ক {toBanglaDigits(idx + 1)}: {c.label} ({toBanglaDigits(c.papers.length)}টি)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleBrowserPrintChunk}
                  disabled={isExporting}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg whitespace-nowrap"
                >
                  <Printer className="w-4 h-4" />
                  <span>চাঙ্ক প্রিন্ট / Save PDF</span>
                </button>
              </div>
            </div>
          )}
        </main>

        <footer className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-500">
          <span className="inline-flex items-center gap-1">
            <Download className="w-3.5 h-3.5" />
            AlQuran IndoPak + Amiri + Noto Sans Bengali · A5 Landscape (210×148mm)
          </span>
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            className="px-4 py-1.5 font-medium bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg disabled:opacity-40"
          >
            বন্ধ করুন
          </button>
        </footer>
      </div>
    </div>
  );
};

export default BatchPdfModal;
