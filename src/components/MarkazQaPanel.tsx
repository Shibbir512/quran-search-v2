import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { MarkazAuditReport } from '../utils/qaReviewerClient';

interface MarkazQaPanelProps {
  report: MarkazAuditReport;
  onClose?: () => void;
}

const VERDICT_STYLE: Record<
  MarkazAuditReport['verdict'],
  { bg: string; border: string; text: string; badge: string }
> = {
  'প্রিন্টের জন্য প্রস্তুত': {
    bg: 'bg-teal-50/60',
    border: 'border-teal-200',
    text: 'text-teal-900',
    badge: 'bg-teal-700 text-white',
  },
  'সতর্কতাসহ প্রস্তুত': {
    bg: 'bg-amber-50/60',
    border: 'border-amber-200',
    text: 'text-amber-900',
    badge: 'bg-amber-600 text-white',
  },
  'পুনর্বিবেচনা প্রয়োজন': {
    bg: 'bg-red-50/60',
    border: 'border-red-200',
    text: 'text-red-900',
    badge: 'bg-red-700 text-white',
  },
};

export const MarkazQaPanel: React.FC<MarkazQaPanelProps> = ({ report, onClose }) => {
  const [expanded, setExpanded] = useState(true);
  const style = VERDICT_STYLE[report.verdict] || VERDICT_STYLE['সতর্কতাসহ প্রস্তুত'];

  return (
    <section
      className={`rounded-xl border ${style.border} ${style.bg} p-4 transition-colors`}
      style={{ fontFamily: "'Noto Sans Bengali', sans-serif" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles className={`w-4 h-4 ${style.text}`} />
          <h3 className="text-sm font-bold text-slate-900">মারকায অডিট রিপোর্ট (AI QA)</h3>
          <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${style.badge}`}>
            {report.verdict}
          </span>
          {report.isOfflineFallback && (
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
              অফলাইন বিশ্লেষণ
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 px-2 py-1 rounded-md bg-white/80 border border-slate-200"
          >
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>{expanded ? 'সংকুচিত' : 'বিস্তারিত'}</span>
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 px-2 py-1 rounded-md bg-white/80 border border-slate-200"
            >
              বন্ধ
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="mt-3 space-y-3 text-xs sm:text-sm text-slate-800">
          <p className="leading-relaxed">{report.summaryBn}</p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {report.highlightsBn.length > 0 && (
              <div className="rounded-lg bg-white border border-slate-200 p-3 space-y-1.5">
                <p className="text-xs font-bold text-teal-800 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>ভালো দিকসমূহ</span>
                </p>
                <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                  {report.highlightsBn.map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
              </div>
            )}

            {report.warningsBn.length > 0 && (
              <div className="rounded-lg bg-white border border-amber-200 p-3 space-y-1.5">
                <p className="text-xs font-bold text-amber-800 flex items-center gap-1.5">
                  {report.verdict === 'পুনর্বিবেচনা প্রয়োজন' ? (
                    <ShieldAlert className="w-3.5 h-3.5 text-red-700" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5" />
                  )}
                  <span>সতর্কতা ও ঝুঁকি</span>
                </p>
                <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                  {report.warningsBn.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="rounded-lg bg-white border border-slate-200 px-3 py-2 flex items-start gap-2 text-xs text-slate-800">
            <Info className="w-4 h-4 text-teal-700 flex-shrink-0 mt-0.5" />
            <span>
              <strong>করণীয়:</strong> {report.actionBn}
            </span>
          </div>
        </div>
      )}
    </section>
  );
};

export default MarkazQaPanel;
