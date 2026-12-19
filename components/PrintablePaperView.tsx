import React, { useState, lazy, Suspense } from 'react';
import { ArrowLeft, FileDown, Pencil, Printer } from 'lucide-react';
import type { SavedQuestionPaper } from '../types';
import { toBanglaDigits } from '../utils/surahData';
import PaperSheetContent from './PaperSheetContent';
const BatchPdfModal = lazy(() => import('./BatchPdfModal'));

interface PrintablePaperViewProps {
  paper: SavedQuestionPaper | null;
  allPapers: SavedQuestionPaper[];
  onSelectPaper: (paper: SavedQuestionPaper) => void;
  onBack: () => void;
  onEdit: (paper: SavedQuestionPaper) => void;
}

const PrintablePaperView: React.FC<PrintablePaperViewProps> = ({
  paper,
  allPapers,
  onSelectPaper,
  onBack,
  onEdit,
}) => {
  const [isBatchModalOpen, setBatchModalOpen] = useState(false);

  if (!paper) {
    return (
      <>
        {isBatchModalOpen && (
          <Suspense fallback={null}>
            <BatchPdfModal papers={allPapers} onClose={() => setBatchModalOpen(false)} />
          </Suspense>
        )}
        <div className="max-w-4xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900">প্রিন্ট সেকশন (A4)</h1>
              <p className="text-sm text-slate-500 mt-1">
                পরিচ্ছন্ন বাংলা ও আরবি A4 প্রশ্নপত্র দেখতে ও প্রিন্ট করতে নিচ থেকে একটি সংরক্ষিত প্রশ্নপত্র নির্বাচন করুন।
              </p>
            </div>
            {allPapers.length > 0 && (
              <button
                type="button"
                onClick={() => setBatchModalOpen(true)}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 px-4 py-2 rounded-lg transition-colors whitespace-nowrap"
              >
                <FileDown className="w-4 h-4" />
                <span>ব্যাচ PDF এক্সপোর্ট ({toBanglaDigits(allPapers.length)})</span>
              </button>
            )}
          </div>

          {allPapers.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-slate-500 text-sm">
              এখনো কোনো সংরক্ষিত প্রশ্নপত্র নেই। প্রথমে নতুন প্রশ্নপত্র তৈরি করুন।
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
              {allPapers.map((item) => (
                <button
                  key={item.id}
                  onClick={() => onSelectPaper(item)}
                  className="w-full text-left px-4 sm:px-6 py-4 hover:bg-slate-50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                      {item.madrasaName || item.madrasa}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {item.markaz} · {item.marhala} · পাড়া {item.paraGroup} ·{' '}
                      {toBanglaDigits(item.quranQuestions.length)} টি কুরআন প্রশ্ন
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-teal-700 whitespace-nowrap">
                    প্রিভিউ ও প্রিন্ট →
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </>
    );
  }

  return (
    <>
      {isBatchModalOpen && (
        <Suspense fallback={null}>
          <BatchPdfModal papers={allPapers} onClose={() => setBatchModalOpen(false)} />
        </Suspense>
      )}
      <div className="space-y-5 max-w-4xl mx-auto">
        {/* Toolbar (hidden on print) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-3 py-2 rounded-lg transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>তালিকায় ফিরুন</span>
            </button>

            {allPapers.length > 1 && (
              <select
                value={paper.id}
                onChange={(e) => {
                  const chosen = allPapers.find((p) => p.id === e.target.value);
                  if (chosen) onSelectPaper(chosen);
                }}
                className="hidden sm:block text-sm border border-slate-300 rounded-lg px-2.5 py-2 bg-white max-w-[240px] truncate"
              >
                {allPapers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.madrasaName || p.madrasa} ({p.paraGroup})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {allPapers.length > 1 && (
              <button
                type="button"
                onClick={() => setBatchModalOpen(true)}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 px-3.5 py-2 rounded-lg transition-colors whitespace-nowrap"
              >
                <FileDown className="w-4 h-4" />
                <span>ব্যাচ PDF ({toBanglaDigits(allPapers.length)})</span>
              </button>
            )}
            <button
              onClick={() => onEdit(paper)}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 hover:text-slate-900 border border-slate-300 bg-white hover:bg-slate-50 px-3.5 py-2 rounded-lg transition-colors whitespace-nowrap"
            >
              <Pencil className="w-4 h-4" />
              <span>সম্পাদনা</span>
            </button>
            <button
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 px-4 py-2 rounded-lg transition-colors whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>প্রিন্ট / PDF</span>
            </button>
          </div>
        </div>

        {/* Clean A4 Printable Sheet */}
        <PaperSheetContent
          paper={paper}
          className="print-area border border-slate-200 rounded-xl p-6 sm:p-10 md:p-12"
        />
      </div>
    </>
  );
};

export default PrintablePaperView;
