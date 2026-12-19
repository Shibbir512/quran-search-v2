import React from 'react';
import { ArrowLeft, Pencil, Printer } from 'lucide-react';
import type { SavedQuestionPaper } from '../types';
import { tajweedQuestions, duaMasalaQuestions } from '../utils/questionData';
import { getSurahByNumber, toBanglaDigits } from '../utils/surahData';
import emblemImg from '../src/assets/images/madrasa_board_emblem_1797670489278.jpg';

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
  if (!paper) {
    return (
      <div className="max-w-4xl space-y-5">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">প্রিন্ট সেকশন (A4)</h1>
          <p className="text-sm text-slate-500 mt-1">
            পরিচ্ছন্ন বাংলা ও আরবি A4 প্রশ্নপত্র দেখতে ও প্রিন্ট করতে নিচ থেকে একটি সংরক্ষিত প্রশ্নপত্র নির্বাচন করুন।
          </p>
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
                    {item.markaz} · {item.marhala} · পাড়া {item.paraGroup} · {toBanglaDigits(item.quranQuestions.length)} টি কুরআন প্রশ্ন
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
    );
  }

  // Resolve Tajweed & Dua/Masala items from snapshots with built-in fallback
  const tajweedItems =
    paper.tajweedSnapshot && paper.tajweedSnapshot.length > 0
      ? paper.tajweedSnapshot
      : paper.tajweedQuestionIds
          .map((id) => tajweedQuestions.find((q) => q.id === id))
          .filter(Boolean)
          .map((q) => ({ id: q!.id, text: q!.text }));

  const duaMasalaItems =
    paper.duaMasalaSnapshot && paper.duaMasalaSnapshot.length > 0
      ? paper.duaMasalaSnapshot
      : paper.duaMasalaQuestionIds
          .map((id) => duaMasalaQuestions.find((q) => q.id === id))
          .filter(Boolean)
          .map((q) => ({ id: q!.id, type: q!.type, text: q!.text }));

  const formatSurahReference = (surahStr: string) => {
    return surahStr
      .split(',')
      .map((part) => {
        const num = parseInt(part.trim(), 10);
        const info = !Number.isNaN(num) ? getSurahByNumber(num) : undefined;
        return info ? `${info.nameBn} (${toBanglaDigits(num)})` : part.trim();
      })
      .join(', ');
  };

  return (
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

        <div className="flex items-center gap-2">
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
      <article className="print-area bg-white border border-slate-200 rounded-xl p-6 sm:p-10 md:p-12 text-slate-900">
        {/* Bismillah + Board Header */}
        <header className="text-center border-b-2 border-slate-900 pb-5 mb-6">
          <p className="font-arabic text-xl sm:text-2xl text-slate-800 text-center mb-3">
            بِسْمِ اللّٰهِ الرَّحْمٰنِ الرَّحِيْمِ
          </p>

          <div className="flex items-center justify-center gap-3.5">
            <img
              src={emblemImg}
              alt="বোর্ড লোগো"
              className="w-12 h-12 sm:w-14 sm:h-14 object-contain flex-shrink-0"
              referrerPolicy="no-referrer"
            />
            <div className="text-center">
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 leading-tight">
                তানযীমূল মাদারিসিল ক্বাওমিয়া নরসিংদী
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                (নরসিংদী জেলা ক্বওমী মাদরাসা পরিষদ)
              </p>
            </div>
          </div>

          {paper.examTitle && (
            <p className="text-base font-semibold text-teal-900 mt-3">{paper.examTitle}</p>
          )}
        </header>

        {/* Metadata Grid */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-y-2.5 gap-x-8 pb-5 mb-6 border-b border-slate-300 text-sm">
          <div className="flex gap-2">
            <span className="font-semibold text-slate-700 whitespace-nowrap">মাদরাসা:</span>
            <span className="text-slate-900">{paper.madrasaName || paper.madrasa}</span>
          </div>
          <div className="flex gap-2">
            <span className="font-semibold text-slate-700 whitespace-nowrap">মারকায:</span>
            <span className="text-slate-900">{paper.markaz}</span>
          </div>
          <div className="flex gap-2">
            <span className="font-semibold text-slate-700 whitespace-nowrap">মারহালা:</span>
            <span className="text-slate-900">{paper.marhala}</span>
          </div>
          <div className="flex gap-2">
            <span className="font-semibold text-slate-700 whitespace-nowrap">পাড়া গ্রুপ:</span>
            <span className="text-slate-900">{paper.paraGroup}</span>
          </div>
          <div className="flex gap-2 tabular-nums">
            <span className="font-semibold text-slate-700 whitespace-nowrap">তারিখ:</span>
            <span className="text-slate-900">
              {paper.createdAt.toLocaleDateString('bn-BD', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              })}
            </span>
          </div>
          <div className="flex gap-2 tabular-nums">
            <span className="font-semibold text-slate-700 whitespace-nowrap">মোট কুরআন প্রশ্ন:</span>
            <span className="text-slate-900">{toBanglaDigits(paper.quranQuestions.length)} টি</span>
          </div>
        </section>

        {/* Quran Questions Section */}
        <section className="space-y-6 mb-8">
          <h2 className="text-base font-bold text-slate-900 pb-1.5 border-b border-slate-200">
            ক. পবিত্র কুরআন মাজীদ থেকে তিলাওয়াত
          </h2>

          <div className="space-y-5">
            {paper.quranQuestions.map((q, index) => (
              <div
                key={`${q.id}-${index}`}
                className="print-break-inside-avoid pb-4 border-b border-dashed border-slate-200 last:border-b-0"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                  <span className="text-sm font-bold text-slate-900">
                    প্রশ্ন {toBanglaDigits(index + 1)}:
                  </span>
                  <span className="text-xs text-slate-600 tabular-nums">
                    সূরা: {formatSurahReference(q.surah)} · আয়াত: {toBanglaDigits(q.ayat)} · পৃষ্ঠা: {toBanglaDigits(q.page)}
                  </span>
                </div>
                <p className="font-arabic text-2xl sm:text-[26px] leading-[2.1] text-slate-900 bg-slate-50/70 sm:bg-transparent p-3 sm:p-0 rounded-lg">
                  {q.text}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Tajweed Section */}
        {tajweedItems.length > 0 && (
          <section className="print-break-inside-avoid mb-8">
            <h2 className="text-base font-bold text-slate-900 pb-1.5 border-b border-slate-200 mb-3">
              খ. তাজবীদ সংক্রান্ত প্রশ্ন
            </h2>
            <ol className="space-y-2 text-sm sm:text-base text-slate-800 list-decimal list-inside">
              {tajweedItems.map((item) => (
                <li key={item.id} className="leading-relaxed">
                  {item.text}
                </li>
              ))}
            </ol>
          </section>
        )}

        {/* Dua & Masala Section */}
        {duaMasalaItems.length > 0 && (
          <section className="print-break-inside-avoid mb-10">
            <h2 className="text-base font-bold text-slate-900 pb-1.5 border-b border-slate-200 mb-3">
              গ. দোয়া ও মাসআলা
            </h2>
            <ol className="space-y-2 text-sm sm:text-base text-slate-800 list-decimal list-inside">
              {duaMasalaItems.map((item) => (
                <li key={item.id} className="leading-relaxed">
                  <span className="font-semibold text-slate-700">({item.type})</span> {item.text}
                </li>
              ))}
            </ol>
          </section>
        )}

        {/* Examiner Signature Footer */}
        <footer className="print-break-inside-avoid pt-10 mt-8 border-t border-slate-300 flex flex-wrap justify-between gap-8 text-xs sm:text-sm text-slate-700">
          <div className="min-w-[160px] text-center">
            <div className="border-b border-slate-400 h-6 mb-1.5" />
            <p className="font-medium">পরীক্ষকের নাম ও স্বাক্ষর</p>
          </div>
          <div className="min-w-[140px] text-center">
            <div className="border-b border-slate-400 h-6 mb-1.5" />
            <p className="font-medium">তারিখ</p>
          </div>
        </footer>
      </article>
    </div>
  );
};

export default PrintablePaperView;
