import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Building2,
  CheckCircle2,
  FileDown,
  Loader2,
  PauseCircle,
  Pencil,
  Play,
  RefreshCw,
  Scissors,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Trash2,
  Undo2,
  UploadCloud,
  Wrench,
  X,
} from 'lucide-react';
import { markazData, type Madrasa } from '../utils/madrasaData';
import {
  tajweed1Questions,
  tajweed2Questions,
  masala1Questions,
  masala2Questions,
} from '../utils/questionData';
import { getSurahByNumber, toBanglaDigits } from '../utils/surahData';
import { smartTrimArabicAyahs, smartTrimForExamPaper } from '../utils/arabicTrim';
import { MushafPageViewer, type MushafApplyPayload } from './MushafPageViewer';
import { parseQuestionRef, type AyahSelectionRange } from '../utils/mushafLayout';
import { getCachedAyahRangeText, prefetchSurahs } from '../utils/quranApiService';
import { getHafeziParaPage, getHafeziParaPageFromOnline, getVerifiedMushafPagesFile } from '../utils/mushafDataStore';
import { createPolicyEngineContext } from '../utils/questionSelectionEngine';
import {
  SPOILER_FLOOR_WARNING_BN,
  auditMarkazPaper,
  buildActiveGlobalIndex,
  buildBatchTopReusedRanges,
  canonicalMutashabihatGroupId,
  computeOrderSpreadMetrics,
  createAntiClusterSeed,
  estimateZeroDuplicateCapacity,
  generateMarkazBatchAsync,
  orderPapersAntiCluster,
  paraGroupToDivisionKey,
  toBaseDecadeMode,
  type AuditStatus,
  type AyahSpanRef,
  type MarkazAuditScorecard,
  type MarkazGeneratedPaper,
  type MarkazParaGroup,
  type ZeroDuplicateCapacityEstimate,
} from '../utils/markazFairnessEngine';
import {
  repairAllRedPapers,
  repairAllYellowPapers,
  repairSingleMarkazPaper,
} from '../utils/markazBatchRepair';
import {
  DEFAULT_ELIGIBLE_RANGE,
} from '../src/lib/examPreFlightEngine';
import {
  buildAllDivisionSegments,
} from '../src/lib/divisionSegments';
import {
  emptyUsageStats,
  loadUsageStats,
  reconcileUsageStatsWithActivePapers,
  saveUsageStats,
  verifyMushafDataIntegrity,
  type ActivePaperUsageLike,
  type QuestionUsageStats,
} from '../utils/questionUsageStatsStore';
import {
  makeDeterministicPaperId,
  saveQuestionPapersBatchChunked,
  type BulkSaveProgress,
  type PaperInput,
} from '../utils/questionService';
import {
  exportPdfChunksSequentially,
  type BatchPdfProgress,
} from '../utils/batchPdfService';
import { validatePapersBeforePrint } from '../utils/printValidation';
import {
  loadBulkCheckpoint,
  saveBulkCheckpoint,
  clearBulkCheckpoint,
  type BulkDraftItem,
} from '../utils/bulkCheckpointStore';
import {
  deleteMarkazDraft,
  listMarkazDrafts,
  saveMarkazDraft,
  type MarkazLocalDraft,
} from '../utils/markazDraftStore';
import {
  applyTrimSuggestionSafely,
  generateMarkazAuditReport,
  reviewSuspiciousTrims,
  type MarkazAuditMetrics,
  type MarkazAuditReport,
  type TrimQaInputItem,
  type TrimQaResult,
} from '../src/utils/qaReviewerClient';
import type {
  CustomQuestion,
  MushafDataset,
  MutashabihatDataset,
  QuranQuestion,
  SavedQuestionPaper,
  VerificationPolicy,
} from '../types';

const MarkazQaPanel = lazy(() => import('../src/components/MarkazQaPanel'));

interface MarkazGeneratorPanelProps {
  ownerId: string;
  activePapers: SavedQuestionPaper[];
  activePapersLoaded?: boolean;
  activePapersError?: string | null;
  onRefreshActivePapers?: () => Promise<void>;
  customQuestions: CustomQuestion[];
  mushafDataset: MushafDataset;
  mutashabihatDataset: MutashabihatDataset;
  allowSampleLines: boolean;
  examTitle: string;
  onExamTitleChange: (title: string) => void;
  onBatchSaved: (savedCount: number) => void;
  onEditDraftItem?: (index: number, item: BulkDraftItem) => void;
}

interface MarkazDraftRow {
  index: number;
  docId: string;
  paper: PaperInput;
  generated: MarkazGeneratedPaper;
}

const PARA_GROUP_OPTIONS: Array<{
  value: MarkazParaGroup;
  label: string;
  marhala: 'দশ পারা' | 'বিশ পারা' | 'ত্রিশ পারা';
  paraLabel: string;
}> = [
  { value: '1-10', label: 'পারা ১–১০ (১ম দশক)', marhala: 'দশ পারা', paraLabel: '১-১০' },
  { value: '11-20', label: 'পারা ১১–২০ (২য় দশক)', marhala: 'দশ পারা', paraLabel: '১১-২০' },
  { value: '21-30', label: 'পারা ২১–৩০ (৩য় দশক)', marhala: 'দশ পারা', paraLabel: '২১-৩০' },
  {
    value: 'p20_12',
    label: 'পারা ১–২০ (১ম ও ২য় দশক · ২:১ / ১:২)',
    marhala: 'বিশ পারা',
    paraLabel: '১-২০',
  },
  {
    value: 'p20_23',
    label: 'পারা ১১–৩০ (২য় ও ৩য় দশক · ২:১ / ১:২)',
    marhala: 'বিশ পারা',
    paraLabel: '১১-৩০',
  },
  {
    value: 'p20_13',
    label: 'পারা ১–১০ ও ২১–৩০ (১ম ও ৩য় দশক · ২:১ / ১:২)',
    marhala: 'বিশ পারা',
    paraLabel: '১-১০ - ২১-৩০',
  },
  { value: 'all_three', label: 'তিন দশক একত্রে (পারা ১–৩০)', marhala: 'ত্রিশ পারা', paraLabel: '১-৩০' },
];

const AUDIT_BADGE: Record<AuditStatus, { label: string; cls: string }> = {
  green: { label: 'সবুজ', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  yellow: { label: 'হলুদ', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  red: { label: 'লাল', cls: 'bg-red-50 text-red-700 border-red-200' },
};

const REGION_BN: Record<string, string> = {
  start: 'শুরু (১–৫)',
  middle: 'মাঝ (৬–১০)',
  end: 'শেষ (১১–১৫)',
};

const DIFF_BN: Record<string, string> = {
  easy: 'সহজ',
  medium: 'মধ্যম',
  hard: 'কঠিন',
};

const P10_GROUP_OPTIONS = PARA_GROUP_OPTIONS.filter((o) => o.marhala === 'দশ পারা');
const P20_GROUP_OPTIONS = PARA_GROUP_OPTIONS.filter((o) => o.marhala === 'বিশ পারা');
const P30_GROUP_OPTIONS = PARA_GROUP_OPTIONS.filter((o) => o.marhala === 'ত্রিশ পারা');

interface MarkazPreviewRowProps {
  row: MarkazDraftRow;
  isSaved: boolean;
  isReviewed: boolean;
  isBusy: boolean;
  qa0?: TrimQaResult;
  qa1?: TrimQaResult;
  qa2?: TrimQaResult;
  onToggleReviewed: (docId: string) => void;
  onRepairRow: (rowIndex: number) => void;
  onEditRow: (rowIndex: number) => void;
  onApplyQaCut: (rangeKey: string) => void;
}

/**
 * Memoized preview table row with `content-visibility: auto` so switching top-level
 * dropdowns (Zone, Markaz, Para Group, Set Count) never re-renders 25–100 Arabic rows.
 */
const MarkazPreviewRow = React.memo<MarkazPreviewRowProps>(({
  row,
  isSaved,
  isReviewed,
  isBusy,
  qa0,
  qa1,
  qa2,
  onToggleReviewed,
  onRepairRow,
  onEditRow,
  onApplyQaCut,
}) => {
  const audit = row.generated.audit;
  const badge = AUDIT_BADGE[audit.status];
  const qaByIdx = [qa0, qa1, qa2];

  return (
    <tr
      style={{ contentVisibility: 'auto', containIntrinsicSize: '170px' }}
      className={
        isSaved
          ? 'bg-emerald-50/30 align-top'
          : isReviewed
            ? 'bg-teal-50/20 align-top'
            : 'hover:bg-slate-50/60 align-top'
      }
    >
      <td className="px-4 py-3 space-y-1.5 whitespace-nowrap">
        <div className="flex items-center gap-1.5 tabular-nums">
          <span className="font-bold text-slate-900">#{toBanglaDigits(row.index + 1)}</span>
          <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${badge.cls}`}>
            {badge.label}
          </span>
          {isSaved && (
            <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-700 font-semibold">
              <CheckCircle2 className="w-3 h-3" />
              সেভড
            </span>
          )}
        </div>
        <label
          className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[10px] font-semibold cursor-pointer select-none transition-colors ${
            isReviewed
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-white text-slate-600 border-slate-200 hover:border-teal-300'
          }`}
        >
          <input
            type="checkbox"
            checked={isReviewed}
            onChange={() => onToggleReviewed(row.docId)}
            className="h-3 w-3 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
          />
          <span>দেখা হয়েছে</span>
        </label>
        {audit.attempts > 1 && (
          <p className="text-[10px] text-slate-500 inline-flex items-center gap-1">
            <RefreshCw className="w-3 h-3" />
            {toBanglaDigits(audit.attempts)} চেষ্টা
          </p>
        )}
        {audit.hardErrors.map((e, i) => (
          <p key={i} className="text-[10px] text-red-700 max-w-[180px] whitespace-normal">
            • {e}
          </p>
        ))}
        {audit.softWarnings.map((w, i) => (
          <p key={i} className="text-[10px] text-amber-800 max-w-[180px] whitespace-normal">
            • {w}
          </p>
        ))}
        {(audit.infoNotes || []).map((note, i) => (
          <p key={`info_${i}`} className="text-[10px] text-sky-700 max-w-[180px] whitespace-normal">
            • {note}
          </p>
        ))}
      </td>

      {row.generated.selected.questions.map((q, qIdx) => {
        const sInfo = getSurahByNumber(q.surah_number);
        const sName = sInfo ? sInfo.nameBn : `সূরা ${toBanglaDigits(q.surah_number)}`;
        const qText = row.paper.quranQuestions[qIdx]?.text || '';
        const isShiftedBadge = Boolean(audit.shiftedQuestionIndices?.includes(qIdx));
        const printPageNum = q.print_page ?? q.online_page + 1;
        const paraInfo =
          getHafeziParaPage(printPageNum) ?? getHafeziParaPageFromOnline(q.online_page);
        const rKey = `${row.docId}_q${qIdx}`;
        const qaRes = qaByIdx[qIdx];
        const hasSuggestion = Boolean(
          qaRes &&
            qaRes.suggestedStartEndIndex !== null &&
            qaRes.suggestedEndStartIndex !== null
        );
        return (
          <td key={qIdx} className="px-4 py-3 space-y-1.5">
            <p className="font-semibold text-slate-800 tabular-nums">
              {sName} ({toBanglaDigits(q.surah_number)}:{toBanglaDigits(q.ayat_range_label)})
            </p>
            <div className="flex flex-wrap gap-1 text-[10px] tabular-nums">
              {paraInfo && (
                <span className="bg-teal-50 text-teal-800 border border-teal-200 px-1.5 py-0.5 rounded font-semibold">
                  পারা {toBanglaDigits(paraInfo.para)} · পৃষ্ঠা {toBanglaDigits(paraInfo.pageInPara)}
                </span>
              )}
              <span className="bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                মোট {toBanglaDigits(q.print_page ?? q.online_page)}
              </span>
              <span className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">
                লাইন {toBanglaDigits(q.start_line)} থেকে · {toBanglaDigits(q.line_count)} লাইন
              </span>
              <span className="bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                {REGION_BN[q.start_region]}
              </span>
              <span className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">
                {DIFF_BN[q.difficulty]}
              </span>
              {isShiftedBadge && (
                <span className="bg-sky-50 text-sky-700 border border-sky-200 px-1.5 py-0.5 rounded font-medium">
                  অন্য মারকায থেকে শিফটেড
                </span>
              )}
            </div>
            <p
              dir="rtl"
              className="font-arabic text-base leading-[1.9] text-slate-900 bg-slate-50/70 p-2 rounded-lg border border-slate-100"
              style={{ letterSpacing: 0 }}
            >
              {qText}
            </p>
            {qaRes && (
              <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] bg-white border-slate-200">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`font-semibold px-1.5 py-0.5 rounded-full ${
                      qaRes.status === 'flagged'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {qaRes.status === 'flagged' ? 'সংশোধন প্রস্তাবিত' : 'ঠিক আছে'}
                  </span>
                  {qaRes.reasonBn && <span className="text-slate-600">{qaRes.reasonBn}</span>}
                </div>
                {qaRes.status === 'flagged' && hasSuggestion && (
                  <button
                    type="button"
                    onClick={() => onApplyQaCut(rKey)}
                    disabled={isSaved}
                    className="font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 disabled:opacity-40 border border-teal-200 px-2 py-0.5 rounded-md whitespace-nowrap"
                  >
                    প্রস্তাবিত কাট প্রয়োগ করুন
                  </button>
                )}
              </div>
            )}
          </td>
        );
      })}

      <td className="px-4 py-3 text-right whitespace-nowrap space-y-1.5">
        {audit.status !== 'green' && (
          <button
            type="button"
            onClick={() => onRepairRow(row.index)}
            disabled={isBusy || isSaved}
            className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-lg border disabled:opacity-40 ${
              audit.status === 'red'
                ? 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
                : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
            }`}
          >
            <Wrench className="w-3 h-3" />
            <span>ঠিক করুন</span>
          </button>
        )}
        <div>
          <button
            type="button"
            onClick={() => onEditRow(row.index)}
            disabled={isBusy || isSaved}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-40 border border-slate-300 px-2.5 py-1.5 rounded-lg"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>সম্পাদনা</span>
          </button>
        </div>
      </td>
    </tr>
  );
});
MarkazPreviewRow.displayName = 'MarkazPreviewRow';

function sanitizePdfToken(text: string): string {
  const ascii = text
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9_\-]/g, '');
  if (ascii.length >= 1) return ascii.slice(0, 40);
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return `M_${hash.toString(36)}`;
}

export const MarkazGeneratorPanel: React.FC<MarkazGeneratorPanelProps> = ({
  ownerId,
  activePapers,
  activePapersLoaded = true,
  activePapersError = null,
  onRefreshActivePapers,
  customQuestions,
  mushafDataset,
  mutashabihatDataset,
  allowSampleLines,
  examTitle,
  onExamTitleChange,
  onBatchSaved,
}) => {
  const flatMadrasas = useMemo(
    () =>
      markazData.flatMap((zone) =>
        zone.madrasas.map((m: Madrasa) => ({
          code: m.code,
          name: m.name,
          zone: zone.name,
        }))
      ),
    []
  );

  const [selectedZone, setSelectedZone] = useState<string>(markazData[0]?.name || '');
  const [markazCode, setMarkazCode] = useState<string>(flatMadrasas[0]?.code || 'M01');
  const [markazName, setMarkazName] = useState<string>(flatMadrasas[0]?.name || 'প্রধান মারকায');
  const [setCount, setSetCount] = useState<number>(60);
  const [paraGroup, setParaGroup] = useState<MarkazParaGroup>('1-10');

  // Persistent Two-Tier Fairness Tracker state (derived directly from active papers when loaded)
  const [usageStats, setUsageStats] = useState<QuestionUsageStats>(() => emptyUsageStats());

  // Generation & Audit state
  const [batchId, setBatchId] = useState<string>('');
  const [rows, setRows] = useState<MarkazDraftRow[]>([]);
  const [scorecard, setScorecard] = useState<MarkazAuditScorecard | null>(null);
  const [auditFilter, setAuditFilter] = useState<'all' | AuditStatus | 'unreviewed' | 'reviewed'>('all');
  const [generating, setGenerating] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);
  // Browser-persistent IndexedDB auto-draft & review progress state
  const [savedDrafts, setSavedDrafts] = useState<MarkazLocalDraft[]>([]);
  const [reviewedIds, setReviewedIds] = useState<Set<string>>(new Set());
  const [lastAutoSavedIso, setLastAutoSavedIso] = useState<string | null>(null);
  const [draftStorageError, setDraftStorageError] = useState<string | null>(null);
  const activeDraftCreatedAtRef = useRef<string>('');
  const draftOwnerLoadedRef = useRef<string>('');
  const suppressAutoSaveRef = useRef<boolean>(false);
  const shuffleCounterRef = useRef<number>(1);
  // W6: Track failed surahs for targeted retry without wiping manual edits
  const [failedSurahsList, setFailedSurahsList] = useState<number[]>([]);
  const [retryingSurahs, setRetryingSurahs] = useState(false);
  // W8: Pending checkpoint banner for MarkazGeneratorPanel
  const [pendingMarkazCheckpoint, setPendingMarkazCheckpoint] = useState<
    Awaited<ReturnType<typeof loadBulkCheckpoint>>
  >(null);

  // Preview Gate Approval & Save state
  const [approved, setApproved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState<BulkSaveProgress | null>(null);
  const [committedIds, setCommittedIds] = useState<Set<string>>(new Set());
  const stopSaveRef = useRef(false);

  // AI QA Reviewer state (Free-Tier safe, optional, non-breaking)
  const [qaLoading, setQaLoading] = useState(false);
  const [qaError, setQaError] = useState<string | null>(null);
  const [qaResults, setQaResults] = useState<Record<string, TrimQaResult>>({});
  const [qaTokenLookup, setQaTokenLookup] = useState<
    Record<string, { itemIndex: number; qIdx: number; tokens: string[] }>
  >({});
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditReport, setAuditReport] = useState<MarkazAuditReport | null>(null);

  // Immediate post-save local active papers overlay so switching Markaz excludes just-saved sets instantly
  const [justSavedLocalPapers, setJustSavedLocalPapers] = useState<ActivePaperUsageLike[]>([]);
  // Repair UX state
  const [repairing, setRepairing] = useState(false);
  const [repairBanner, setRepairBanner] = useState<{
    tone: 'ok' | 'warn';
    text: string;
    unfixableRedCount?: number;
  } | null>(null);

  const effectiveActivePapers = useMemo(() => {
    const byId = new Set<string>();
    const combined: ActivePaperUsageLike[] = [];
    for (const p of activePapers) {
      if (p.id) byId.add(p.id);
      combined.push(p);
    }
    for (const lp of justSavedLocalPapers) {
      if (lp.id && byId.has(lp.id)) continue;
      if (lp.id) byId.add(lp.id);
      combined.push(lp);
    }
    return combined;
  }, [activePapers, justSavedLocalPapers]);

  const globalIndex = useMemo(
    () => buildActiveGlobalIndex(effectiveActivePapers),
    [effectiveActivePapers]
  );

  // Deferred capacity estimate so dropdown closes in <1 frame before background telemetry runs
  const [capacityEstimate, setCapacityEstimate] =
    useState<ZeroDuplicateCapacityEstimate | null>(null);
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      try {
        const ctx = createPolicyEngineContext(mushafDataset, mutashabihatDataset, {
          verificationPolicy: allowSampleLines ? 'allow_sample' : 'verified_only',
          targetMinLines: 10,
          targetMaxLines: 12,
        });
        if (active) setCapacityEstimate(estimateZeroDuplicateCapacity(ctx, paraGroup));
      } catch {
        if (active) setCapacityEstimate(null);
      }
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [mushafDataset, mutashabihatDataset, allowSampleLines, paraGroup]);

  const isCustomMarkaz = useMemo(
    () => !flatMadrasas.some((m) => m.code === markazCode),
    [flatMadrasas, markazCode]
  );

  // 1-click PDF export state
  const [pdfProgress, setPdfProgress] = useState<BatchPdfProgress | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Inline editor modal with 15-line Indo-Pak MushafPageViewer for Markaz rows
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editQuestions, setEditQuestions] = useState<QuranQuestion[]>([]);
  const [previewQuestionIdx, setPreviewQuestionIdx] = useState<number>(0);
  const [showMushafPane, setShowMushafPane] = useState<boolean>(true);
  const [editPrevTexts, setEditPrevTexts] = useState<Record<number, string>>({});

  // Data Integrity Guard
  const integrityReport = useMemo(
    () => verifyMushafDataIntegrity(getVerifiedMushafPagesFile(), mushafDataset),
    [mushafDataset]
  );

  const formatTimeBn = (iso: string): string => {
    try {
      const d = new Date(iso);
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return toBanglaDigits(`${hh}:${mm}`);
    } catch {
      return '';
    }
  };

  const buildCurrentDraft = (
    override: Partial<{
      batchId: string;
      rows: MarkazDraftRow[];
      committedIds: Set<string>;
      reviewedIds: Set<string>;
      approved: boolean;
      createdAtIso: string;
    }> = {}
  ): MarkazLocalDraft | null => {
    const activeBatchId = override.batchId ?? batchId;
    const activeRows = override.rows ?? rows;
    if (!ownerId || !activeBatchId || activeRows.length === 0) return null;
    const pgMeta = PARA_GROUP_OPTIONS.find((p) => p.value === paraGroup);
    const nowIso = new Date().toISOString();
    const createdAtIso =
      override.createdAtIso || activeDraftCreatedAtRef.current || nowIso;
    activeDraftCreatedAtRef.current = createdAtIso;
    return {
      batchId: activeBatchId,
      ownerId,
      markazCode,
      markazName,
      selectedZone,
      division: paraGroupToDivisionKey(paraGroup),
      marhala: pgMeta?.marhala || 'দশ পারা',
      paraGroup,
      examTitle: examTitle.trim(),
      createdAtIso,
      updatedAtIso: nowIso,
      papers: activeRows.map((r) => ({
        index: r.index,
        docId: r.docId,
        paper: r.paper,
        generated: r.generated,
      })),
      committedDocIds: Array.from(override.committedIds ?? committedIds),
      reviewedDocIds: Array.from(override.reviewedIds ?? reviewedIds),
      approvedToSave: override.approved ?? approved,
    };
  };

  const persistDraftNow = async (
    override: Partial<{
      batchId: string;
      rows: MarkazDraftRow[];
      committedIds: Set<string>;
      reviewedIds: Set<string>;
      approved: boolean;
      createdAtIso: string;
    }> = {}
  ) => {
    const draft = buildCurrentDraft(override);
    if (!draft) return;
    const res = await saveMarkazDraft(draft);
    if (!res.saved) {
      setDraftStorageError(
        res.error || 'ব্রাউজার অটো-ড্রাফট সংরক্ষণ ব্যর্থ হয়েছে (IndexedDB ত্রুটি)।'
      );
      return;
    }
    setDraftStorageError(null);
    setLastAutoSavedIso(draft.updatedAtIso);
    const refreshed = await listMarkazDrafts(ownerId);
    setSavedDrafts(refreshed);
  };

  const applyDraftToState = (draft: MarkazLocalDraft) => {
    suppressAutoSaveRef.current = true;
    const validPara = PARA_GROUP_OPTIONS.some((p) => p.value === draft.paraGroup)
      ? (draft.paraGroup as MarkazParaGroup)
      : paraGroup;
    const restoredRows: MarkazDraftRow[] = draft.papers.map((item, idx) => ({
      index: idx,
      docId: item.docId,
      paper: item.paper,
      generated: item.generated,
    }));
    activeDraftCreatedAtRef.current = draft.createdAtIso;
    setBatchId(draft.batchId);
    if (draft.selectedZone) setSelectedZone(draft.selectedZone);
    if (draft.markazCode) setMarkazCode(draft.markazCode);
    setMarkazName(draft.markazName);
    setParaGroup(validPara);
    if (draft.examTitle) onExamTitleChange(draft.examTitle);
    setRows(restoredRows);
    setCommittedIds(new Set(draft.committedDocIds));
    setReviewedIds(new Set(draft.reviewedDocIds));
    setApproved(Boolean(draft.approvedToSave));
    setScorecard(recomputeScorecard(restoredRows, usageStats));
    setLastAutoSavedIso(draft.updatedAtIso);
    setAuditFilter('all');
    setErrorMsg(null);
    setRepairBanner(null);
    setQaError(null);
    setQaResults({});
    setQaTokenLookup({});
    setAuditReport(null);
    setTimeout(() => {
      suppressAutoSaveRef.current = false;
    }, 0);
  };

  const handleDiscardDraft = async (targetBatchId: string, label: string) => {
    const ok =
      typeof window !== 'undefined'
        ? window.confirm(`"${label}" ব্রাউজার ড্রাফটটি স্থায়ীভাবে মুছে ফেলতে চান?`)
        : true;
    if (!ok) return;
    const res = await deleteMarkazDraft(targetBatchId);
    if (!res.deleted) {
      setDraftStorageError(res.error || 'ড্রাফটটি মুছে ফেলা যায়নি।');
      return;
    }
    const nextList = await listMarkazDrafts(ownerId);
    setSavedDrafts(nextList);
    if (targetBatchId === batchId) {
      suppressAutoSaveRef.current = true;
      setBatchId('');
      setRows([]);
      setScorecard(null);
      setCommittedIds(new Set());
      setReviewedIds(new Set());
      setApproved(false);
      setLastAutoSavedIso(null);
      setRepairBanner(null);
      activeDraftCreatedAtRef.current = '';
      setTimeout(() => {
        suppressAutoSaveRef.current = false;
      }, 0);
    }
  };

  // Auto-restore most recent browser-saved Markaz draft for this owner on mount
  useEffect(() => {
    if (!ownerId || draftOwnerLoadedRef.current === ownerId) return;
    draftOwnerLoadedRef.current = ownerId;
    let mounted = true;
    listMarkazDrafts(ownerId)
      .then((drafts) => {
        if (!mounted) return;
        setSavedDrafts(drafts);
        if (drafts.length > 0 && rows.length === 0) {
          applyDraftToState(drafts[0]);
        }
      })
      .catch(() => {
        if (!mounted) return;
        setDraftStorageError('ব্রাউজার ড্রাফট তালিকা লোড করা যায়নি।');
      });
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId]);

  // Debounced auto-save to IndexedDB on every draft mutation, edit, repair, review tick, or chunk commit
  useEffect(() => {
    if (!ownerId || !batchId || rows.length === 0) return;
    if (suppressAutoSaveRef.current) return;
    const timer = window.setTimeout(() => {
      void persistDraftNow();
    }, 200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId, batchId, rows, committedIds, reviewedIds, approved]);

  // W8: Load any interrupted checkpoint for this owner on mount
  useEffect(() => {
    let mounted = true;
    loadBulkCheckpoint(ownerId)
      .then((cp) => {
        if (!mounted || !cp || cp.items.length === 0) return;
        if (cp.batchId.startsWith('mkz_') && cp.committedDocIds.length < cp.items.length) {
          setPendingMarkazCheckpoint(cp);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [ownerId]);

  // W1: Derive global usage stats directly from complete activePapers so deletions always decrement
  useEffect(() => {
    let mounted = true;
    const isFullDataset = activePapersLoaded !== false;
    loadUsageStats(ownerId)
      .then((stored) => {
        if (!mounted) return;
        const reconciled = reconcileUsageStatsWithActivePapers(
          isFullDataset ? emptyUsageStats() : stored,
          activePapers,
          mutashabihatDataset,
          { isFullDataset }
        );
        setUsageStats(reconciled);
      })
      .catch(() => {
        if (!mounted) return;
        setUsageStats(
          reconcileUsageStatsWithActivePapers(
            emptyUsageStats(),
            activePapers,
            mutashabihatDataset,
            { isFullDataset }
          )
        );
      });
    return () => {
      mounted = false;
    };
  }, [ownerId, activePapers, activePapersLoaded, mutashabihatDataset]);

  // Available madrasas inside selected zone
  const zoneMadrasas = useMemo(() => {
    const z = markazData.find((m) => m.name === selectedZone);
    return z ? z.madrasas : [];
  }, [selectedZone]);

  // Live counter of already-saved sets for the selected Markaz
  const savedCountForMarkaz = useMemo(() => {
    const codeNorm = markazCode.trim().toLowerCase();
    const nameNorm = markazName.trim().toLowerCase();
    return activePapers.filter((p) => {
      const pCode = (p.madrasa || '').trim().toLowerCase();
      const pName = (p.madrasaName || '').trim().toLowerCase();
      return (codeNorm && pCode === codeNorm) || (nameNorm && pName === nameNorm);
    }).length;
  }, [activePapers, markazCode, markazName]);

  const savedPapersForMarkaz = useMemo(() => {
    const codeNorm = markazCode.trim().toLowerCase();
    const nameNorm = markazName.trim().toLowerCase();
    return activePapers.filter((p) => {
      const pCode = (p.madrasa || '').trim().toLowerCase();
      const pName = (p.madrasaName || '').trim().toLowerCase();
      return (codeNorm && pCode === codeNorm) || (nameNorm && pName === nameNorm);
    });
  }, [activePapers, markazCode, markazName]);

  const handleZoneChange = (zoneName: string) => {
    setSelectedZone(zoneName);
    const z = markazData.find((m) => m.name === zoneName);
    if (z && z.madrasas.length > 0) {
      setMarkazCode(z.madrasas[0].code);
      setMarkazName(z.madrasas[0].name);
    }
  };

  const handleSelectMadrasa = (code: string) => {
    setMarkazCode(code);
    const found = flatMadrasas.find((m) => m.code === code);
    if (found) {
      setMarkazName(found.name);
      setSelectedZone(found.zone);
    }
  };

  // তাজবীদ ১ -> ১ নং প্রশ্ন, তাজবীদ ২ -> ২ নং প্রশ্ন; মাসায়েল ১ -> ১ নং প্রশ্ন, মাসায়েল ২ -> ২ নং প্রশ্ন
  const pickBankForSet = (idx: number) => {
    const t1 = tajweed1Questions[idx % tajweed1Questions.length];
    const t2 = tajweed2Questions[idx % tajweed2Questions.length];
    const m1 = masala1Questions[idx % masala1Questions.length];
    const m2 = masala2Questions[idx % masala2Questions.length];

    const tajChosen = [t1, t2]
      .filter(Boolean)
      .map((q) => ({ id: q.id, text: q.text }));
    const dmChosen = [m1, m2]
      .filter(Boolean)
      .map((q) => ({ id: q.id, type: q.type, text: q.text }));

    void customQuestions;

    return {
      tajweedQuestionIds: tajChosen.map((t) => t.id),
      tajweedSnapshot: tajChosen,
      duaMasalaQuestionIds: dmChosen.map((d) => d.id),
      duaMasalaSnapshot: dmChosen,
    };
  };

  const handleGenerateMarkaz = async () => {
    setErrorMsg(null);
    setWarningMsg(null);
    setApproved(false);
    setSaveProgress(null);
    setCommittedIds(new Set());
    setPdfProgress(null);
    setAuditFilter('all');

    if (!activePapersLoaded) {
      setErrorMsg(
        activePapersError ||
          'সক্রিয় প্রশ্নপত্রের সম্পূর্ণ তালিকা এখনো লোড হয়নি। অনুগ্রহ করে লোড শেষ হওয়া পর্যন্ত অপেক্ষা করুন।'
      );
      return;
    }

    if (!markazCode.trim() && !markazName.trim()) {
      setErrorMsg('অনুগ্রহ করে মারকায কোড বা নাম নির্বাচন করুন।');
      return;
    }

    const clampedCount = Math.min(100, Math.max(1, Math.floor(setCount)));
    setSetCount(clampedCount);

    if (!integrityReport.valid) {
      setErrorMsg(`ডেটা ইন্টিগ্রিটি ত্রুটি: ${integrityReport.errors.join(' ')}`);
      return;
    }

    const verificationPolicy: VerificationPolicy = allowSampleLines
      ? 'allow_sample'
      : 'verified_only';
    const paraMeta = PARA_GROUP_OPTIONS.find((o) => o.value === paraGroup) || PARA_GROUP_OPTIONS[0];
    const newBatchId = `mkz_${sanitizePdfToken(markazCode || markazName)}_${Date.now().toString(36)}`;

    setGenerating(true);
    try {
      setProgressText('১৫-লাইন মুসহাফ ও মুতাশাবিহাত ক্যান্ডিডেট বিশ্লেষণ হচ্ছে...');
      await new Promise((r) => setTimeout(r, 0));

      const ctx = createPolicyEngineContext(mushafDataset, mutashabihatDataset, {
        verificationPolicy,
        targetMinLines: 10,
        targetMaxLines: 12,
      });

      setProgressText(
        `${markazName} এর জন্য ${toBanglaDigits(clampedCount)} টি ইউনিক প্রশ্নপত্র তৈরি ও অডিট হচ্ছে...`
      );
      await new Promise((r) => setTimeout(r, 0));

      const result = await generateMarkazBatchAsync(
        ctx,
        {
          markazCode: markazCode.trim(),
          markazName: markazName.trim(),
          markazZone: selectedZone.trim() || markazName.trim(),
          paraGroup,
          setCount: clampedCount,
          previousMarkazId: usageStats.lastMarkazId,
          marhala: paraMeta.marhala,
          paraGroupLabel: paraMeta.paraLabel,
          verificationPolicy,
          batchId: newBatchId,
          activePapers: effectiveActivePapers,
          globalIndex,
        },
        usageStats,
        {
          yieldEvery: 2,
          onProgress: (done, total) => {
            setProgressText(
              `${markazName} — ${toBanglaDigits(done)} / ${toBanglaDigits(total)} টি প্রশ্নপত্র তৈরি হচ্ছে...`
            );
          },
        }
      );

      // Fetch unique surahs with retry pass
      const uniqueSurahs = Array.from(
        new Set(result.papers.flatMap((p) => p.selected.questions.map((q) => q.surah_number)))
      );
      setProgressText(`আরবি আয়াত টেক্সট লোড হচ্ছে (${toBanglaDigits(uniqueSurahs.length)} টি সূরা)...`);
      const fetchRes = await prefetchSurahs(uniqueSurahs, 3, (done, total) => {
        setProgressText(`আরবি আয়াত লোড হচ্ছে (${toBanglaDigits(done)}/${toBanglaDigits(total)} সূরা)...`);
      });

      let failedSurahs = fetchRes.failedSurahs;
      if (failedSurahs.length > 0) {
        setProgressText(`বাদ পড়া ${toBanglaDigits(failedSurahs.length)} টি সূরা রিট্রাই হচ্ছে...`);
        const retryRes = await prefetchSurahs(failedSurahs, 2);
        failedSurahs = retryRes.failedSurahs;
      }

      setFailedSurahsList(failedSurahs);
      if (failedSurahs.length > 0) {
        setWarningMsg(
          `${toBanglaDigits(failedSurahs.length)} টি সূরার আরবি টেক্সট লোড হয়নি (সূরা: ${failedSurahs.map((s) => toBanglaDigits(s)).join(', ')})। সেভ বা PDF করার আগে "ব্যর্থ সূরা পুনরায় লোড করুন" বাটনে ক্লিক করুন।`
        );
      }

      // Collect opening prefixes across the batch for deterministic Prefix/Fasila Collision Check
      setProgressText('স্মার্ট অটো-ট্রিম, প্রিফিক্স কলিশন ও স্পয়লার গার্ড প্রয়োগ হচ্ছে...');
      const seenOpeningPrefixes: string[] = [];
      const builtRows: MarkazDraftRow[] = [];

      result.papers.forEach((genPaper, idx) => {
        let paperHasSpoilerConflict = false;
        const quranQuestions: QuranQuestion[] = genPaper.selected.questions.map((q, qIdx) => {
          const rawArabic = getCachedAyahRangeText(q.surah_number, q.from_ayah, q.to_ayah);
          const forbiddenPhrases =
            qIdx === 0
              ? []
              : Array.from(
                  new Set(
                    q.mutashabihat.flatMap((m) => [
                      ...(m.snippet_ar ? [m.snippet_ar] : []),
                      ...(m.references || []).map((r) => r.snippet_ar || '').filter(Boolean),
                    ])
                  )
                );

          const trimmed = rawArabic
            ? smartTrimForExamPaper(rawArabic, {
                existingOpeningPrefixes: seenOpeningPrefixes,
                forbiddenMutashabihatPhrases: forbiddenPhrases,
                maxCollisionStartWords: 10,
                surahNumber: q.surah_number,
                fromAyah: q.from_ayah,
              })
            : null;

          if (qIdx > 0 && trimmed?.spoilerConflict) {
            paperHasSpoilerConflict = true;
          }
          if (trimmed?.openingPhrase) {
            seenOpeningPrefixes.push(trimmed.openingPhrase);
          }

          return {
            id: qIdx + 1,
            surah: String(q.surah_number),
            ayat: q.ayat_range_label,
            page: String(q.print_page ?? q.online_page),
            onlinePage: q.online_page,
            startLine: q.start_line,
            batchId: newBatchId,
            mutashabihatIds: q.mutashabihat.map((m) => m.id),
            text:
              trimmed?.text ||
              `[সূরা ${toBanglaDigits(q.surah_number)}, আয়াত ${toBanglaDigits(q.ayat_range_label)} — আরবি টেক্সট লোড হয়নি]`,
          };
        });

        // C4 Guard 4: Floor/particle spoiler conflicts downgrade green -> yellow (never red)
        let adjustedGenPaper = genPaper;
        if (paperHasSpoilerConflict) {
          const nextSoft = genPaper.audit.softWarnings.includes(SPOILER_FLOOR_WARNING_BN)
            ? genPaper.audit.softWarnings
            : [...genPaper.audit.softWarnings, SPOILER_FLOOR_WARNING_BN];
          const nextStatus: AuditStatus =
            genPaper.audit.hardErrors.length > 0 ? 'red' : 'yellow';
          adjustedGenPaper = {
            ...genPaper,
            audit: { ...genPaper.audit, status: nextStatus, softWarnings: nextSoft },
            selected: {
              ...genPaper.selected,
              warnings: [...genPaper.audit.hardErrors, ...nextSoft],
            },
          };
        }

        const bank = pickBankForSet(idx);
        const paper: PaperInput = {
          marhala: paraMeta.marhala,
          paraGroup: paraMeta.paraLabel,
          markaz: selectedZone.trim() || markazName.trim(),
          madrasa: markazCode.trim() || markazName.trim(),
          madrasaName: markazName.trim() || markazCode.trim(),
          examTitle: examTitle.trim(),
          quranQuestions,
          ...bank,
        };

        const docId = makeDeterministicPaperId(
          newBatchId,
          idx,
          markazCode.trim() || markazName.trim(),
          ownerId
        );
        builtRows.push({ index: idx, docId, paper, generated: adjustedGenPaper });
      });

      const finalScorecard = {
        ...recomputeScorecard(
          builtRows,
          usageStats,
          result.auditScorecard.slotParaCoverage,
          result.auditScorecard.slotTargetGaps
        ),
        surahStartStats: result.surahStartStats,
      };
      const newCreatedAt = new Date().toISOString();
      activeDraftCreatedAtRef.current = newCreatedAt;
      const freshEmptySet = new Set<string>();
      setBatchId(newBatchId);
      setRows(builtRows);
      setScorecard(finalScorecard);
      setCommittedIds(freshEmptySet);
      setReviewedIds(freshEmptySet);
      setAuditFilter('all');
      setQaError(null);
      setQaResults({});
      setQaTokenLookup({});
      setAuditReport(null);
      setRepairBanner(null);
      void persistDraftNow({
        batchId: newBatchId,
        rows: builtRows,
        committedIds: freshEmptySet,
        reviewedIds: freshEmptySet,
        approved: false,
        createdAtIso: newCreatedAt,
      });
      if (finalScorecard.redCount > 0) {
        setErrorMsg(
          `Policy v2.2 অডিটে ${toBanglaDigits(finalScorecard.redCount)} টি লাল (Red) প্রশ্নপত্র পাওয়া গেছে। সেগুলো সম্পাদনা বা বাদ না দেওয়া পর্যন্ত সংরক্ষণ বন্ধ থাকবে।`
        );
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'মারকায প্রশ্নপত্র তৈরিতে ত্রুটি ঘটেছে।');
    } finally {
      setGenerating(false);
      setProgressText('');
    }
  };

  const redPaperCount = useMemo(
    () => rows.filter((r) => r.generated.audit.status === 'red').length,
    [rows]
  );
  const yellowPaperCount = useMemo(
    () => rows.filter((r) => r.generated.audit.status === 'yellow').length,
    [rows]
  );

  // Re-trim only modified rows using verified Arabic + prefix collision & spoiler guard
  const rebuildRowsFromGeneratedPapers = async (
    nextGenPapers: MarkazGeneratedPaper[],
    changedIndices: Set<number>
  ): Promise<MarkazDraftRow[]> => {
    const surahsToFetch = Array.from(
      new Set(
        nextGenPapers
          .filter((_, idx) => changedIndices.has(idx))
          .flatMap((p) => p.selected.questions.map((q) => q.surah_number))
      )
    );
    if (surahsToFetch.length > 0) {
      await prefetchSurahs(surahsToFetch, 3);
    }

    const seenPrefixes: string[] = [];
    return rows.map((row, idx) => {
      const genPaper = nextGenPapers[idx];
      if (!changedIndices.has(idx)) {
        // Keep healthy rows untouched and track their opening prefix
        for (const q of row.paper.quranQuestions) {
          const op = (q.text || '').split(/\s*\.\.\.\s*/)[0]?.trim();
          if (op) seenPrefixes.push(op);
        }
        return { ...row, generated: genPaper };
      }

      let paperHasSpoilerConflict = false;
      const nextQuranQuestions: QuranQuestion[] = genPaper.selected.questions.map((q, qIdx) => {
        const rawArabic = getCachedAyahRangeText(q.surah_number, q.from_ayah, q.to_ayah);
        const forbiddenPhrases =
          qIdx === 0
            ? []
            : Array.from(
                new Set(
                  q.mutashabihat.flatMap((m) => [
                    ...(m.snippet_ar ? [m.snippet_ar] : []),
                    ...(m.references || []).map((r) => r.snippet_ar || '').filter(Boolean),
                  ])
                )
              );
        const trimmed = rawArabic
          ? smartTrimForExamPaper(rawArabic, {
              existingOpeningPrefixes: seenPrefixes,
              forbiddenMutashabihatPhrases: forbiddenPhrases,
              maxCollisionStartWords: 10,
              surahNumber: q.surah_number,
              fromAyah: q.from_ayah,
            })
          : null;
        if (qIdx > 0 && trimmed?.spoilerConflict) paperHasSpoilerConflict = true;
        if (trimmed?.openingPhrase) seenPrefixes.push(trimmed.openingPhrase);
        return {
          id: qIdx + 1,
          surah: String(q.surah_number),
          ayat: q.ayat_range_label,
          page: String(q.print_page ?? q.online_page),
          onlinePage: q.online_page,
          startLine: q.start_line,
          batchId,
          mutashabihatIds: q.mutashabihat.map((m) => m.id),
          text:
            trimmed?.text ||
            `[সূরা ${toBanglaDigits(q.surah_number)}, আয়াত ${toBanglaDigits(q.ayat_range_label)} — আরবি টেক্সট লোড হয়নি]`,
        };
      });

      let adjustedGen = genPaper;
      if (paperHasSpoilerConflict && genPaper.audit.status !== 'red') {
        const nextSoft = genPaper.audit.softWarnings.includes(SPOILER_FLOOR_WARNING_BN)
          ? genPaper.audit.softWarnings
          : [...genPaper.audit.softWarnings, SPOILER_FLOOR_WARNING_BN];
        adjustedGen = {
          ...genPaper,
          audit: { ...genPaper.audit, status: 'yellow', softWarnings: nextSoft },
          selected: { ...genPaper.selected, warnings: [...genPaper.audit.hardErrors, ...nextSoft] },
        };
      }

      return {
        ...row,
        generated: adjustedGen,
        paper: { ...row.paper, quranQuestions: nextQuranQuestions },
      };
    });
  };

  const handleRepairAllRed = async () => {
    if (repairing || redPaperCount === 0) return;
    setRepairing(true);
    setErrorMsg(null);
    setRepairBanner(null);
    try {
      const ctx = createPolicyEngineContext(mushafDataset, mutashabihatDataset, {
        verificationPolicy: allowSampleLines ? 'allow_sample' : 'verified_only',
        targetMinLines: 10,
        targetMaxLines: 12,
      });
      const summary = repairAllRedPapers(
        ctx,
        rows.map((r) => r.generated),
        {
          paraGroup,
          markazId: (markazCode || markazName || 'markaz').trim(),
          usageStats,
          globalIndex,
        }
      );
      const nextRows = await rebuildRowsFromGeneratedPapers(
        summary.papers,
        new Set(summary.changedIndices)
      );
      setRows(nextRows);
      const nextScore = {
        ...recomputeScorecard(
          nextRows,
          usageStats,
          scorecard?.slotParaCoverage,
          scorecard?.slotTargetGaps
        ),
        surahStartStats: scorecard?.surahStartStats,
      };
      setScorecard(nextScore);
      setRepairBanner({
        tone: summary.remainingCount === 0 ? 'ok' : 'warn',
        text: summary.messageBn,
        unfixableRedCount: nextScore.redCount,
      });
      if (nextScore.redCount === 0) setErrorMsg(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'লাল প্রশ্নপত্র সংশোধনে ত্রুটি হয়েছে।');
    } finally {
      setRepairing(false);
    }
  };

  const handleRepairAllYellow = async () => {
    if (repairing || yellowPaperCount === 0) return;
    setRepairing(true);
    setErrorMsg(null);
    setRepairBanner(null);
    try {
      const ctx = createPolicyEngineContext(mushafDataset, mutashabihatDataset, {
        verificationPolicy: allowSampleLines ? 'allow_sample' : 'verified_only',
        targetMinLines: 10,
        targetMaxLines: 12,
      });
      const summary = repairAllYellowPapers(
        ctx,
        rows.map((r) => r.generated),
        {
          paraGroup,
          markazId: (markazCode || markazName || 'markaz').trim(),
          usageStats,
          globalIndex,
        }
      );
      const nextRows = await rebuildRowsFromGeneratedPapers(
        summary.papers,
        new Set(summary.changedIndices)
      );
      setRows(nextRows);
      setScorecard({
        ...recomputeScorecard(
          nextRows,
          usageStats,
          scorecard?.slotParaCoverage,
          scorecard?.slotTargetGaps
        ),
        surahStartStats: scorecard?.surahStartStats,
      });
      setRepairBanner({
        tone: summary.remainingCount === 0 ? 'ok' : 'warn',
        text: summary.messageBn,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'হলুদ প্রশ্নপত্র উন্নয়নে ত্রুটি হয়েছে।');
    } finally {
      setRepairing(false);
    }
  };

  const handleRepairSingleRow = async (rowIndex: number) => {
    const targetRow = rows[rowIndex];
    if (!targetRow || repairing) return;
    const status = targetRow.generated.audit.status;
    if (status === 'green') return;
    setRepairing(true);
    setRepairBanner(null);
    try {
      const ctx = createPolicyEngineContext(mushafDataset, mutashabihatDataset, {
        verificationPolicy: allowSampleLines ? 'allow_sample' : 'verified_only',
        targetMinLines: 10,
        targetMaxLines: 12,
      });
      const repaired = repairSingleMarkazPaper(
        ctx,
        targetRow.generated,
        rows.map((r) => r.generated),
        rowIndex,
        {
          paraGroup,
          markazId: (markazCode || markazName || 'markaz').trim(),
          usageStats,
          globalIndex,
          mode: status === 'red' ? 'red' : 'yellow',
        }
      );
      if (!repaired) {
        setRepairBanner({
          tone: 'warn',
          text: `সেট #${toBanglaDigits(rowIndex + 1)}: পুল সীমার কারণে এর চেয়ে ভালো বিকল্প পাওয়া যায়নি।`,
        });
        return;
      }
      const nextGens = rows.map((r, i) => (i === rowIndex ? repaired : r.generated));
      const nextRows = await rebuildRowsFromGeneratedPapers(nextGens, new Set([rowIndex]));
      setRows(nextRows);
      const nextScore = {
        ...recomputeScorecard(
          nextRows,
          usageStats,
          scorecard?.slotParaCoverage,
          scorecard?.slotTargetGaps
        ),
        surahStartStats: scorecard?.surahStartStats,
      };
      setScorecard(nextScore);
      setRepairBanner({
        tone: repaired.audit.status === 'green' ? 'ok' : 'warn',
        text: `সেট #${toBanglaDigits(rowIndex + 1)} হালনাগাদ হয়েছে (${
          repaired.audit.status === 'green'
            ? 'সবুজ'
            : repaired.audit.status === 'yellow'
              ? 'হলুদ'
              : 'লাল'
        })।`,
        unfixableRedCount: nextScore.redCount,
      });
    } finally {
      setRepairing(false);
    }
  };

  const handleRemoveUnfixableRed = () => {
    const kept = rows
      .filter((r) => r.generated.audit.status !== 'red')
      .map((r, newIdx) => ({ ...r, index: newIdx }));
    setRows(kept);
    const nextScore = {
      ...recomputeScorecard(
        kept,
        usageStats,
        scorecard?.slotParaCoverage,
        scorecard?.slotTargetGaps
      ),
      surahStartStats: scorecard?.surahStartStats,
    };
    setScorecard(nextScore);
    setErrorMsg(null);
    setRepairBanner({
      tone: 'ok',
      text: `লাল প্রশ্নপত্র বাদ দেওয়া হয়েছে। এখন মোট ${toBanglaDigits(kept.length)}টি বৈধ প্রশ্নপত্র সংরক্ষণের জন্য প্রস্তুত।`,
      unfixableRedCount: 0,
    });
  };

  // AI QA: Inspect up to 15 suspicious/edge-case trimmed questions using Token-Index Selection
  const handleRunTrimQa = async () => {
    if (rows.length === 0 || qaLoading) return;
    setQaError(null);
    setQaLoading(true);
    try {
      const DANGLING_CHECK = new Set([
        'في', 'من', 'على', 'إلى', 'الى', 'عن', 'إلا', 'الا', 'حتى', 'ثم', 'لا', 'ما', 'إن', 'أن',
      ]);
      const stripMarks = (w: string) =>
        w
          .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200A\u2060]/g, '')
          .replace(/[أإآٱ]/g, 'ا')
          .trim();

      const candidates: Array<{ input: TrimQaInputItem; itemIndex: number; qIdx: number }> = [];
      for (const row of rows) {
        if (candidates.length >= 15) break;
        row.generated.selected.questions.forEach((q, qIdx) => {
          if (candidates.length >= 15) return;
          const qText = row.paper.quranQuestions[qIdx]?.text || '';
          if (!qText || !qText.includes('...')) return;
          const fullText = getCachedAyahRangeText(q.surah_number, q.from_ayah, q.to_ayah);
          if (!fullText) return;
          const tokens = fullText.split(' ').filter(Boolean);
          if (tokens.length < 10) return;

          const [opPart, clPart] = qText.split(/\s*\.\.\.\s*/);
          const opWords = (opPart || '').trim().split(' ').filter(Boolean);
          const clWords = (clPart || '').trim().split(' ').filter(Boolean);
          if (opWords.length === 0 || clWords.length === 0) return;

          const lastOp = stripMarks(opWords[opWords.length - 1]);
          const firstCl = stripMarks(clWords[0]);
          const isSuspicious =
            opWords.length <= 5 ||
            clWords.length <= 4 ||
            DANGLING_CHECK.has(lastOp) ||
            DANGLING_CHECK.has(firstCl) ||
            qIdx > 0;

          if (!isSuspicious) return;
          const startEndIndex = Math.min(tokens.length - 4, Math.max(2, opWords.length - 1));
          const endStartIndex = Math.max(startEndIndex + 3, tokens.length - clWords.length);
          const rangeKey = `${row.docId}_q${qIdx}`;
          candidates.push({
            itemIndex: row.index,
            qIdx,
            input: { rangeKey, tokens, startEndIndex, endStartIndex },
          });
        });
      }

      if (candidates.length === 0) {
        setQaError('বর্তমান ব্যাচে সন্দেহজনক কোনো ট্রিম পাওয়া যায়নি।');
        return;
      }

      const tokenLookup: Record<string, { itemIndex: number; qIdx: number; tokens: string[] }> = {};
      for (const c of candidates) {
        tokenLookup[c.input.rangeKey] = {
          itemIndex: c.itemIndex,
          qIdx: c.qIdx,
          tokens: c.input.tokens,
        };
      }
      const results = await reviewSuspiciousTrims(candidates.map((c) => c.input));
      const nextMap: Record<string, TrimQaResult> = {};
      for (const r of results) {
        if (r.rangeKey) nextMap[r.rangeKey] = r;
      }
      setQaTokenLookup((prev) => ({ ...prev, ...tokenLookup }));
      setQaResults((prev) => ({ ...prev, ...nextMap }));
    } catch (err: any) {
      setQaError(err?.message || 'AI ট্রিম যাচাই করা যায়নি।');
    } finally {
      setQaLoading(false);
    }
  };

  // Apply AI-suggested cut strictly by slicing the original verified Arabic token array
  const handleApplyQaCut = (rangeKey: string) => {
    const result = qaResults[rangeKey];
    const meta = qaTokenLookup[rangeKey];
    if (!result || !meta) return;
    const sliced = applyTrimSuggestionSafely(
      meta.tokens,
      result.suggestedStartEndIndex,
      result.suggestedEndStartIndex
    );
    if (!sliced) {
      setQaError('প্রস্তাবিত কাট ইনডেক্স নিরাপদ সীমার বাইরে থাকায় প্রয়োগ করা হয়নি।');
      return;
    }

    setRows((prevRows) =>
      prevRows.map((row) => {
        if (row.index !== meta.itemIndex) return row;
        const nextQuestions = row.paper.quranQuestions.map((q, idx) =>
          idx === meta.qIdx ? { ...q, text: sliced } : q
        );
        return {
          ...row,
          paper: {
            ...row.paper,
            quranQuestions: nextQuestions,
          },
        };
      })
    );
    setQaResults((prev) => ({
      ...prev,
      [rangeKey]: {
        ...result,
        status: 'ok',
        suggestedStartEndIndex: null,
        suggestedEndStartIndex: null,
        reasonBn: 'প্রস্তাবিত কাট সফলভাবে প্রয়োগ করা হয়েছে।',
      },
    }));
  };

  // Compute strictly anonymized MarkazAuditMetrics locally (zero PII or Markaz names)
  const handleRunMarkazAudit = async () => {
    if (rows.length === 0 || auditLoading) return;
    setAuditLoading(true);
    try {
      const regionTotals = { start: 0, middle: 0, end: 0 };
      const seenRanges = new Set<string>();
      const rangeFreq = new Map<string, number>();
      let duplicateCount = 0;
      let balancedPapers = 0;

      for (const row of rows) {
        const qs = row.generated.selected.questions;
        if (qs.length >= 3 && qs[1].difficulty !== qs[2].difficulty) {
          balancedPapers++;
        }
        qs.forEach((q) => {
          regionTotals[q.start_region] = (regionTotals[q.start_region] || 0) + 1;
          const sig = `${q.surah_number}:${q.from_ayah}-${q.to_ayah}`;
          if (seenRanges.has(sig)) duplicateCount++;
          seenRanges.add(sig);
          rangeFreq.set(sig, (rangeFreq.get(sig) || 0) + 1);
        });
      }

      const totalQuestions = Math.max(1, regionTotals.start + regionTotals.middle + regionTotals.end);
      const topReusedRangesCount = Array.from(rangeFreq.values()).filter((c) => c >= 2).length;
      const flaggedTrimCount = Object.values(qaResults).filter((r) => r.status === 'flagged').length;
      const metrics: MarkazAuditMetrics = {
        totalSets: rows.length,
        decadeMode: paraGroup,
        policyViolations: scorecard?.redCount ?? redPaperCount,
        intraMarkazDuplicates: duplicateCount,
        regionPercentages: {
          start: Math.round((regionTotals.start / totalQuestions) * 100),
          middle: Math.round((regionTotals.middle / totalQuestions) * 100),
          end: Math.round((regionTotals.end / totalQuestions) * 100),
        },
        difficultyBalanceRatio: Number((balancedPapers / Math.max(1, rows.length)).toFixed(2)),
        topReusedRangesCount,
        flaggedTrimCount,
      };
      const report = await generateMarkazAuditReport(metrics);
      setAuditReport(report);
    } finally {
      setAuditLoading(false);
    }
  };

  const handleSaveMarkazBatch = async () => {
    if (rows.length === 0 || !approved) return;

    // C2 & C3: Strictly block saving whenever any 'red' Policy v2.2 / overlap / duplicate paper exists
    if (redPaperCount > 0) {
      setErrorMsg(
        `সংরক্ষণ বন্ধ: এই ব্যাচে ${toBanglaDigits(redPaperCount)} টি লাল (Red) প্রশ্নপত্র রয়েছে (Policy v2.2 লঙ্ঘন, ওভারল্যাপ বা ডুপ্লিকেট)। সেগুলো সংশোধন না করা পর্যন্ত সেভ করা যাবে না।`
      );
      return;
    }

    const validation = validatePapersBeforePrint(rows.map((r) => r.paper));
    if (!validation.valid) {
      setErrorMsg(validation.summaryBn);
      return;
    }

    stopSaveRef.current = false;
    setSaving(true);
    setErrorMsg(null);

    try {
      const saveItems = rows.map((r) => ({ docId: r.docId, paper: r.paper }));
      const finalProgress = await saveQuestionPapersBatchChunked(ownerId, saveItems, {
        chunkSize: 50,
        alreadyCommittedDocIds: committedIds,
        alwaysCheckExisting: true,
        shouldStop: () => stopSaveRef.current,
        onProgress: (p) => {
          setSaveProgress(p);
          setCommittedIds(new Set(p.committedDocIds));
        },
        onChunkCommitted: async (_chunkIds, p) => {
          // Save lightweight crash-safe checkpoint reusing existing store
          const checkpointItems: BulkDraftItem[] = rows.map((r) => ({
            index: r.index,
            docId: r.docId,
            paper: r.paper,
            meta: {
              decadeMode: toBaseDecadeMode(paraGroup),
              examCenterCode: r.paper.madrasa,
              examCenterName: r.paper.madrasaName,
              markaz: r.paper.markaz,
              marhala: r.paper.marhala,
              paraGroup: r.paper.paraGroup,
              q1Summary: `${r.generated.selected.questions[0].surah_number}:${r.generated.selected.questions[0].ayat_range_label}`,
              q2Summary: `${r.generated.selected.questions[1].surah_number}:${r.generated.selected.questions[1].ayat_range_label}`,
              q3Summary: `${r.generated.selected.questions[2].surah_number}:${r.generated.selected.questions[2].ayat_range_label}`,
              q1Lines: r.generated.selected.questions[0].line_count,
              q2Lines: r.generated.selected.questions[1].line_count,
              q3Lines: r.generated.selected.questions[2].line_count,
              difficultyProfile: r.generated.selected.difficulty_profile.join(' → '),
              mutashabihatCount: r.generated.audit.chosenMutashabihatIds.length,
              verificationStatus: r.generated.selected.questions[0].verification_status,
              seedUsed: r.generated.seedUsed,
              historyRecords: r.generated.selected.history_records,
            },
          }));
          const cpRes = await saveBulkCheckpoint({
            batchId,
            ownerId,
            createdAtIso: new Date().toISOString(),
            updatedAtIso: new Date().toISOString(),
            approved: true,
            decadeMode: toBaseDecadeMode(paraGroup),
            examTitle: examTitle.trim(),
            items: checkpointItems,
            committedDocIds: p.committedDocIds,
            failedChunks: p.errors,
          });
          if (!cpRes.saved || cpRes.error) {
            setWarningMsg(
              cpRes.error || 'চেকপয়েন্ট সংরক্ষণে সমস্যা হয়েছে — ব্রাউজার স্টোরেজ পরীক্ষা করুন।'
            );
          }
          // Immediate IndexedDB draft snapshot for crash-safe partial cloud save recovery
          void persistDraftNow({
            committedIds: new Set(p.committedDocIds),
            approved: true,
          });
        },
      });

      setSaveProgress(finalProgress);
      setCommittedIds(new Set(finalProgress.committedDocIds));

      if (finalProgress.committedCount === rows.length && finalProgress.errors.length === 0) {
        // W1: Derive updated stats solely from activePapers + saved papers (never stale pendingNextStats)
        const savedAsActive = rows.map((r) => ({
          id: r.docId,
          markaz: r.paper.markaz,
          madrasa: r.paper.madrasa,
          createdAt: new Date(),
          quranQuestions: r.paper.quranQuestions,
        }));
        // Immediate local overlay so switching to the next Markaz excludes just-saved papers right away
        setJustSavedLocalPapers((prev) => [...prev, ...savedAsActive]);
        const freshStats = reconcileUsageStatsWithActivePapers(
          emptyUsageStats(),
          [...effectiveActivePapers, ...savedAsActive],
          mutashabihatDataset,
          { isFullDataset: true }
        );
        await saveUsageStats(ownerId, freshStats);
        setUsageStats(freshStats);
        await clearBulkCheckpoint();
        // Auto-cleanup active draft from IndexedDB after 100% cloud save (other drafts stay intact)
        if (batchId) {
          await deleteMarkazDraft(batchId);
          setSavedDrafts(await listMarkazDrafts(ownerId));
          setLastAutoSavedIso(null);
          activeDraftCreatedAtRef.current = '';
        }
        void onRefreshActivePapers?.();
        onBatchSaved(finalProgress.committedCount);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'মারকায ব্যাচ সংরক্ষণে ত্রুটি হয়েছে।');
    } finally {
      setSaving(false);
    }
  };

  const handleExportMarkazPdf = async () => {
    // Export current approved draft rows if present, otherwise export already-saved sets for this Markaz
    const targetPapers =
      rows.length > 0 && approved ? rows.map((r) => r.paper) : savedPapersForMarkaz;

    if (targetPapers.length === 0) {
      setErrorMsg('PDF ডাউনলোডের জন্য কোনো অনুমোদিত বা সংরক্ষিত প্রশ্নপত্র নেই।');
      return;
    }

    const safeMarkazSlug = sanitizePdfToken(markazCode || markazName);
    const fileName = `Markaz_${safeMarkazSlug}_${targetPapers.length}Sets.pdf`;

    setErrorMsg(null);
    setExportingPdf(true);
    try {
      const res = await exportPdfChunksSequentially(
        [
          {
            chunkIndex: 0,
            fileName,
            label: `${markazName} (${toBanglaDigits(targetPapers.length)} সেট)`,
            papers: targetPapers,
          },
        ],
        {
          onProgress: (p) => setPdfProgress(p),
        }
      );
      if (res.status === 'error') {
        setErrorMsg(res.errorMessage || 'PDF তৈরির সময় সমস্যা হয়েছে।');
      }
    } finally {
      setExportingPdf(false);
    }
  };

  const reviewedCount = useMemo(
    () => rows.filter((r) => reviewedIds.has(r.docId)).length,
    [rows, reviewedIds]
  );
  const unreviewedCount = Math.max(0, rows.length - reviewedCount);

  // Keep latest handlers in refs so memoized preview rows never bust React.memo on unrelated changes
  const toggleReviewed = useCallback((docId: string) => {
    setReviewedIds((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) next.delete(docId);
      else next.add(docId);
      return next;
    });
  }, []);

  const repairSingleRowRef = useRef<(idx: number) => void>(() => {});
  const openEditorRef = useRef<(idx: number) => void>(() => {});
  const applyQaCutRef = useRef<(key: string) => void>(() => {});
  repairSingleRowRef.current = (idx: number) => {
    void handleRepairSingleRow(idx);
  };
  openEditorRef.current = (idx: number) => {
    openEditor(idx);
  };
  applyQaCutRef.current = (key: string) => {
    handleApplyQaCut(key);
  };

  const stableRepairRow = useCallback((idx: number) => repairSingleRowRef.current(idx), []);
  const stableOpenEditor = useCallback((idx: number) => openEditorRef.current(idx), []);
  const stableApplyQaCut = useCallback((key: string) => applyQaCutRef.current(key), []);

  const visibleRows = useMemo(() => {
    if (auditFilter === 'all') return rows;
    if (auditFilter === 'reviewed') return rows.filter((r) => reviewedIds.has(r.docId));
    if (auditFilter === 'unreviewed') return rows.filter((r) => !reviewedIds.has(r.docId));
    return rows.filter((r) => r.generated.audit.status === auditFilter);
  }, [rows, auditFilter, reviewedIds]);

  const openEditor = (idx: number) => {
    const row = rows[idx];
    if (!row) return;
    setEditingIdx(idx);
    setPreviewQuestionIdx(0);
    setShowMushafPane(true);
    setEditPrevTexts({});
    setEditQuestions(row.paper.quranQuestions.map((q) => ({ ...q })));
  };

  const closeEditor = () => {
    setEditingIdx(null);
    setEditPrevTexts({});
  };

  const recomputeScorecard = (
    nextRows: MarkazDraftRow[],
    _stats: QuestionUsageStats,
    baseCoverage?: [string, string, string],
    baseTargetGaps?: [number, number, number]
  ): MarkazAuditScorecard => {
    const seenRanges = new Set<string>();
    const seenSpans: AyahSpanRef[] = [];
    const seenGroups = new Set<string>();
    let intraMarkazDuplicates = 0;
    let intraMarkazMutDuplicates = 0;
    let greenCount = 0;
    let yellowCount = 0;
    let redCount = 0;
    let shiftedVariantCount = 0;
    let crossMarkazExactReuseCount = 0;
    let crossMarkazOverlapCount = 0;
    const regionDistribution = { start: 0, middle: 0, end: 0 };
    const difficultyBalance = { easy: 0, medium: 0, hard: 0 };
    const slotParas: [Set<number>, Set<number>, Set<number>] = [new Set(), new Set(), new Set()];
    for (const r of nextRows) {
      if (r.generated.audit.status === 'green') greenCount++;
      else if (r.generated.audit.status === 'yellow') yellowCount++;
      else redCount++;
      shiftedVariantCount += r.generated.audit.shiftedVariantCount ?? 0;
      crossMarkazExactReuseCount += r.generated.audit.crossMarkazExactReuseCount ?? 0;
      crossMarkazOverlapCount += r.generated.audit.crossMarkazOverlapCount ?? 0;
      r.generated.selected.questions.forEach((q, qIdx) => {
        const key = `${q.surah_number}:${q.from_ayah}-${q.to_ayah}`;
        if (seenRanges.has(key) || seenSpans.some((s) => s.surah_number === q.surah_number && s.from_ayah <= q.to_ayah && q.from_ayah <= s.to_ayah)) {
          intraMarkazDuplicates++;
        } else {
          seenRanges.add(key);
          seenSpans.push({ surah_number: q.surah_number, from_ayah: q.from_ayah, to_ayah: q.to_ayah });
        }
        regionDistribution[q.start_region] = (regionDistribution[q.start_region] ?? 0) + 1;
        difficultyBalance[q.difficulty] = (difficultyBalance[q.difficulty] ?? 0) + 1;
        if (qIdx < 3) {
          const pp = q.print_page ?? q.online_page + 1;
          const pInfo = getHafeziParaPage(pp) ?? getHafeziParaPageFromOnline(q.online_page);
          if (pInfo?.para) slotParas[qIdx].add(pInfo.para);
        }
      });
      for (const gId of r.generated.audit.chosenCanonicalGroupIds) {
        if (seenGroups.has(gId)) intraMarkazMutDuplicates++;
        else seenGroups.add(gId);
      }
    }
    const formatCov = (slotIdx: 0 | 1 | 2): string => {
      const denom = baseCoverage?.[slotIdx]?.split('/')[1];
      return denom ? `${slotParas[slotIdx].size}/${denom}` : `${slotParas[slotIdx].size}`;
    };
    const slotParaCoverage: [string, string, string] = [
      formatCov(0),
      formatCov(1),
      formatCov(2),
    ];
    const spreadMetrics = computeOrderSpreadMetrics(
      nextRows.map((r) => ({
        slots: r.generated.selected.questions.map((q) => {
          const pp = q.print_page ?? q.online_page + 1;
          const pInfo = getHafeziParaPage(pp) ?? getHafeziParaPageFromOnline(q.online_page);
          return {
            printPage: pp,
            onlinePage: q.online_page,
            para: pInfo?.para ?? 0,
            surah: q.surah_number,
            fromAyah: q.from_ayah,
          };
        }),
        hasSurahStart: r.generated.selected.questions.some((q) => q.from_ayah === 1),
      }))
    );
    const totalQs = Math.max(1, nextRows.length * 3);
    return {
      totalSets: nextRows.length,
      intraMarkazDuplicates,
      intraMarkazMutDuplicates,
      greenCount,
      yellowCount,
      redCount,
      regionDistribution,
      regionDistributionPct: {
        start: Math.round((regionDistribution.start / totalQs) * 100),
        middle: Math.round((regionDistribution.middle / totalQs) * 100),
        end: Math.round((regionDistribution.end / totalQs) * 100),
      },
      difficultyBalance,
      difficultyBalancePct: {
        easy: Math.round((difficultyBalance.easy / totalQs) * 100),
        medium: Math.round((difficultyBalance.medium / totalQs) * 100),
        hard: Math.round((difficultyBalance.hard / totalQs) * 100),
      },
      // Fix: compute topReusedRanges strictly from ALL generated papers in the current batch
      topReusedRanges: buildBatchTopReusedRanges(
        nextRows.map((r) => r.generated),
        5
      ),
      shiftedVariantCount,
      crossMarkazExactReuseCount,
      crossMarkazOverlapCount,
      slotParaCoverage,
      consecutiveAdjacentPairs: spreadMetrics.consecutiveAdjacentPairs,
      sequential3Runs: spreadMetrics.sequential3Runs,
      minConsecutiveSlotGap: spreadMetrics.minConsecutiveSlotGap,
      medianConsecutiveSlotGap: spreadMetrics.medianConsecutiveSlotGap,
      slotTargetGaps: baseTargetGaps,
    };
  };

  const handleReshuffleRows = () => {
    if (rows.length <= 2 || editingIdx !== null || repairing || saving || generating) return;
    shuffleCounterRef.current += 1;
    const freshSeed =
      (createAntiClusterSeed(
        `${batchId || markazCode}:${Date.now()}:${shuffleCounterRef.current}`
      ) ^
        Math.imul(shuffleCounterRef.current, 0x9e3779b9)) >>>
      0;
    const reordered = orderPapersAntiCluster(
      rows,
      (r) => ({
        slots: r.generated.selected.questions.map((q) => {
          const pp = q.print_page ?? q.online_page + 1;
          const pInfo = getHafeziParaPage(pp) ?? getHafeziParaPageFromOnline(q.online_page);
          return {
            printPage: pp,
            onlinePage: q.online_page,
            para: pInfo?.para ?? 0,
            surah: q.surah_number,
            fromAyah: q.from_ayah,
          };
        }),
        difficultyPair: `${r.generated.selected.questions[1]?.difficulty ?? ''}+${r.generated.selected.questions[2]?.difficulty ?? ''}`,
        hasSurahStart: r.generated.selected.questions.some((q) => q.from_ayah === 1),
      }),
      freshSeed
    ).map((r, idx) => ({ ...r, index: idx }));
    setRows(reordered);
    setScorecard((prev) => ({
      ...recomputeScorecard(
        reordered,
        usageStats,
        prev?.slotParaCoverage,
        prev?.slotTargetGaps
      ),
      surahStartStats: prev?.surahStartStats,
    }));
    setQaTokenLookup((prev) => {
      if (Object.keys(prev).length === 0) return prev;
      const next: typeof prev = {};
      for (const [k, v] of Object.entries(prev)) {
        const m = /^(.+)_q\d+$/.exec(k);
        const foundIdx = m ? reordered.findIndex((r) => r.docId === m[1]) : -1;
        next[k] = foundIdx >= 0 ? { ...v, itemIndex: foundIdx } : v;
      }
      return next;
    });
  };

  // W3: Re-run full Policy v2.2 audit and refresh scorecard/usage stats after every manual edit
  const saveEditor = () => {
    if (editingIdx === null) return;
    const targetRow = rows[editingIdx];
    if (!targetRow) {
      closeEditor();
      return;
    }

    const updatedSelectedQs = targetRow.generated.selected.questions.map((origQ, qIdx) => {
      const edited = editQuestions[qIdx];
      if (!edited) return origQ;
      const parsed = parseQuestionRef(edited.surah, edited.ayat, edited.page);
      const nextSurah = parsed.surah ?? origQ.surah_number;
      const nextFrom = parsed.fromAyah ?? origQ.from_ayah;
      const nextTo = parsed.toAyah ?? origQ.to_ayah;
      const nextPrint = parsed.printPage ?? origQ.print_page ?? origQ.online_page;
      const changedRef =
        nextSurah !== origQ.surah_number ||
        nextFrom !== origQ.from_ayah ||
        nextTo !== origQ.to_ayah;
      const nextOnline =
        changedRef && nextPrint > 1 ? nextPrint - 1 : (edited.onlinePage ?? origQ.online_page);
      return {
        ...origQ,
        surah_number: nextSurah,
        from_ayah: nextFrom,
        to_ayah: nextTo,
        ayat_range_label: nextFrom === nextTo ? `${nextFrom}` : `${nextFrom}-${nextTo}`,
        print_page: nextPrint,
        online_page: nextOnline,
        start_line: edited.startLine ?? origQ.start_line,
      };
    }) as [
      MarkazGeneratedPaper['selected']['questions'][0],
      MarkazGeneratedPaper['selected']['questions'][1],
      MarkazGeneratedPaper['selected']['questions'][2],
    ];

    const updatedQuranQuestions: QuranQuestion[] = editQuestions.map((eq, qIdx) => ({
      ...eq,
      onlinePage: updatedSelectedQs[qIdx]?.online_page ?? eq.onlinePage,
      startLine: updatedSelectedQs[qIdx]?.start_line ?? eq.startLine,
      batchId: eq.batchId || batchId,
      mutashabihatIds:
        eq.mutashabihatIds ?? updatedSelectedQs[qIdx]?.mutashabihat.map((m) => m.id) ?? [],
    }));

    const otherRows = rows.filter((_, i) => i !== editingIdx);
    const otherRanges = new Set<string>();
    const otherSpans: AyahSpanRef[] = [];
    const otherMuts = new Set<string>();
    const otherGroups = new Set<string>();
    for (const r of otherRows) {
      for (const q of r.generated.selected.questions) {
        otherRanges.add(`${q.surah_number}:${q.from_ayah}-${q.to_ayah}`);
        otherSpans.push({
          surah_number: q.surah_number,
          from_ayah: q.from_ayah,
          to_ayah: q.to_ayah,
        });
        for (const m of q.mutashabihat) {
          otherMuts.add(m.id);
          otherGroups.add(canonicalMutashabihatGroupId(m));
        }
      }
    }

    const updatedSelected = {
      ...targetRow.generated.selected,
      questions: updatedSelectedQs,
    };
    const divisionKey = paraGroupToDivisionKey(paraGroup);
    const reAudited = auditMarkazPaper(
      updatedSelected,
      usageStats,
      otherRanges,
      otherMuts,
      targetRow.generated.audit.attempts,
      {
        division: divisionKey,
        segmentsMap: buildAllDivisionSegments(DEFAULT_ELIGIBLE_RANGE),
        usedSpansInMarkazBefore: otherSpans,
        usedGroupsInMarkazBefore: otherGroups,
        allowQ1StartRegionFallback: true,
      }
    );
    updatedSelected.warnings = [...reAudited.hardErrors, ...reAudited.softWarnings];

    const updatedRow: MarkazDraftRow = {
      ...targetRow,
      paper: { ...targetRow.paper, quranQuestions: updatedQuranQuestions },
      generated: {
        ...targetRow.generated,
        selected: updatedSelected,
        audit: reAudited,
        usageRef: {
          rangeKeys: updatedSelectedQs.map((q) => `${q.surah_number}:${q.from_ayah}-${q.to_ayah}`),
          mutashabihatIds: reAudited.chosenMutashabihatIds,
        },
      },
    };

    const nextRows = rows.map((r, i) => (i === editingIdx ? updatedRow : r));
    setRows(nextRows);
    setScorecard((prev) => ({
      ...recomputeScorecard(
        nextRows,
        usageStats,
        prev?.slotParaCoverage,
        prev?.slotTargetGaps
      ),
      surahStartStats: prev?.surahStartStats,
    }));
    // W8: Save checkpoint on draft edit (keyed by batchId)
    if (batchId) {
      void saveBulkCheckpoint({
        batchId,
        ownerId,
        createdAtIso: new Date().toISOString(),
        updatedAtIso: new Date().toISOString(),
        approved: false,
        decadeMode: toBaseDecadeMode(paraGroup),
        examTitle: examTitle.trim(),
        items: nextRows.map((r) => ({
          index: r.index,
          docId: r.docId,
          paper: r.paper,
          meta: {
            decadeMode: toBaseDecadeMode(paraGroup),
            examCenterCode: r.paper.madrasa,
            examCenterName: r.paper.madrasaName,
            markaz: r.paper.markaz,
            marhala: r.paper.marhala,
            paraGroup: r.paper.paraGroup,
            q1Summary: `${r.generated.selected.questions[0].surah_number}:${r.generated.selected.questions[0].ayat_range_label}`,
            q2Summary: `${r.generated.selected.questions[1].surah_number}:${r.generated.selected.questions[1].ayat_range_label}`,
            q3Summary: `${r.generated.selected.questions[2].surah_number}:${r.generated.selected.questions[2].ayat_range_label}`,
            q1Lines: r.generated.selected.questions[0].line_count,
            q2Lines: r.generated.selected.questions[1].line_count,
            q3Lines: r.generated.selected.questions[2].line_count,
            difficultyProfile: r.generated.selected.difficulty_profile.join(' → '),
            mutashabihatCount: r.generated.audit.chosenMutashabihatIds.length,
            verificationStatus: r.generated.selected.questions[0].verification_status,
            seedUsed: r.generated.seedUsed,
            historyRecords: r.generated.selected.history_records,
          },
        })),
        committedDocIds: Array.from(committedIds),
        failedChunks: [],
      }).then((cpRes) => {
        if (!cpRes.saved || cpRes.error) {
          setWarningMsg(cpRes.error || 'চেকপয়েন্ট সংরক্ষণে সমস্যা হয়েছে।');
        }
      });
    }
    if (reAudited.status === 'red') {
      setErrorMsg(
        `সম্পাদিত সেট #${toBanglaDigits(editingIdx + 1)}-এ Policy v2.2 ত্রুটি পাওয়া গেছে: ${reAudited.hardErrors.join(' ')}`
      );
    } else if (nextRows.every((r) => r.generated.audit.status !== 'red')) {
      setErrorMsg(null);
    }
    setApproved(false);
    closeEditor();
  };

  const handleApplyMushafSelection = (payload: MushafApplyPayload) => {
    const target = editQuestions[previewQuestionIdx];
    if (target?.text) {
      setEditPrevTexts((prev) => ({ ...prev, [previewQuestionIdx]: target.text }));
    }
    setEditQuestions((prev) =>
      prev.map((item, idx) =>
        idx === previewQuestionIdx
          ? {
              ...item,
              surah: payload.surah,
              ayat: payload.ayat,
              page: payload.page,
              text: payload.text,
            }
          : item
      )
    );
  };

  // W6: Retry ONLY failed surahs and update ONLY affected placeholder questions (preserves manual edits)
  const handleRetryFailedSurahs = async () => {
    if (failedSurahsList.length === 0 || retryingSurahs) return;
    setRetryingSurahs(true);
    try {
      const res = await prefetchSurahs(failedSurahsList, 2);
      const stillFailed = new Set(res.failedSurahs);
      setFailedSurahsList(res.failedSurahs);

      setRows((prevRows) =>
        prevRows.map((row) => {
          let changed = false;
          const nextQs = row.paper.quranQuestions.map((q, qIdx) => {
            const sq = row.generated.selected.questions[qIdx];
            if (!sq) return q;
            const isPlaceholder =
              !q.text || q.text.includes('আরবি টেক্সট লোড হয়নি');
            if (!isPlaceholder || stillFailed.has(sq.surah_number)) return q;
            const rawArabic = getCachedAyahRangeText(sq.surah_number, sq.from_ayah, sq.to_ayah);
            if (!rawArabic) return q;
            const forbiddenPhrases =
              qIdx === 0
                ? []
                : Array.from(
                    new Set(
                      sq.mutashabihat.flatMap((m) => [
                        ...(m.snippet_ar ? [m.snippet_ar] : []),
                        ...(m.references || []).map((r) => r.snippet_ar || '').filter(Boolean),
                      ])
                    )
                  );
            const trimmed = smartTrimForExamPaper(rawArabic, {
              forbiddenMutashabihatPhrases: forbiddenPhrases,
              maxCollisionStartWords: 10,
              surahNumber: sq.surah_number,
              fromAyah: sq.from_ayah,
            });
            changed = true;
            return { ...q, text: trimmed.text };
          });
          return changed ? { ...row, paper: { ...row.paper, quranQuestions: nextQs } } : row;
        })
      );

      if (res.failedSurahs.length === 0) {
        setWarningMsg(null);
      } else {
        setWarningMsg(
          `এখনো ${toBanglaDigits(res.failedSurahs.length)} টি সূরা লোড হয়নি (সূরা: ${res.failedSurahs.map((s) => toBanglaDigits(s)).join(', ')})।`
        );
      }
    } finally {
      setRetryingSurahs(false);
    }
  };

  const canExportPdf =
    !exportingPdf &&
    ((rows.length > 0 && approved) || (rows.length === 0 && savedPapersForMarkaz.length > 0));

  return (
    <div className="space-y-5">
      {/* Data Integrity Status */}
      {!integrityReport.valid && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800 space-y-1">
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <span>ডেটা ইন্টিগ্রিটি গার্ড সতর্কতা</span>
          </div>
          <ul className="list-disc pl-5 text-xs space-y-0.5">
            {integrityReport.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Non-blocking IndexedDB Draft Storage Warning */}
      {draftStorageError && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 text-xs text-amber-900 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0 text-amber-700" />
            <span>{draftStorageError}</span>
          </div>
          <button
            type="button"
            onClick={() => setDraftStorageError(null)}
            className="text-amber-700 hover:text-amber-950"
            aria-label="বন্ধ করুন"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Compact Multi-Draft Switcher Bar (Browser-Only IndexedDB Auto-Drafts) */}
      {savedDrafts.length > 0 && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-slate-700">
              ব্রাউজারে সংরক্ষিত ড্রাফট ({toBanglaDigits(savedDrafts.length)}/{toBanglaDigits(10)})
            </span>
            {lastAutoSavedIso && rows.length > 0 && (
              <span className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full font-medium tabular-nums">
                <CheckCircle2 className="w-3 h-3" />
                <span>ব্রাউজারে অটো-সেভড ✓ ({formatTimeBn(lastAutoSavedIso)})</span>
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {savedDrafts.map((d) => {
              const isActive = d.batchId === batchId;
              const pgOpt = PARA_GROUP_OPTIONS.find((p) => p.value === d.paraGroup);
              const total = d.papers.length;
              const revCnt = d.reviewedDocIds.filter((id) =>
                d.papers.some((p) => p.docId === id)
              ).length;
              const partialSaved = d.committedDocIds.length;
              return (
                <div
                  key={d.batchId}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] transition-colors ${
                    isActive
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-800 border-slate-200 hover:border-teal-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => applyDraftToState(d)}
                    disabled={saving || generating}
                    className="text-left flex flex-wrap items-center gap-1.5 disabled:opacity-50"
                  >
                    <span className="font-semibold truncate max-w-[160px]">{d.markazName}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] ${
                        isActive ? 'bg-teal-600 text-white' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {pgOpt?.paraLabel || d.paraGroup} · {toBanglaDigits(total)} সেট
                    </span>
                    <span
                      className={`tabular-nums ${
                        isActive ? 'text-teal-100' : 'text-slate-500'
                      }`}
                    >
                      {toBanglaDigits(revCnt)}/{toBanglaDigits(total)} দেখা হয়েছে
                    </span>
                    {partialSaved > 0 && (
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          isActive
                            ? 'bg-emerald-500 text-white'
                            : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        }`}
                      >
                        সেভড {toBanglaDigits(partialSaved)}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDiscardDraft(d.batchId, d.markazName)}
                    disabled={saving}
                    title="এই ড্রাফট মুছুন"
                    className={`ml-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                      isActive
                        ? 'text-teal-100 hover:bg-teal-800 hover:text-white'
                        : 'text-red-600 hover:bg-red-50'
                    }`}
                  >
                    মুছুন
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Focused Markaz Control Panel */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-teal-700" />
              <span>মারকাযভিত্তিক প্রশ্নপত্র জেনারেটর (১০–১০০ সেট · ১০০% রুল-ভিত্তিক)</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              কোনো AI/LLM API ছাড়াই ৩-স্তর Anti-Repetition (বিশ্বব্যাপী ইউনিক → ১–২ লাইন শিফট → নিরাপদ ফলব্যাক) ও Policy v2.2 হার্ড চেকের মাধ্যমে প্রতি মারকাযে ইউনিক প্রশ্নপত্র তৈরি হয়।
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-center">
            <div className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs tabular-nums">
              <span className="text-slate-500">এই মারকাযে সংরক্ষিত: </span>
              <span className="font-bold text-teal-800">{toBanglaDigits(savedCountForMarkaz)} সেট</span>
            </div>
            <button
              type="button"
              onClick={handleExportMarkazPdf}
              disabled={!canExportPdf}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-40 text-white transition-colors whitespace-nowrap"
            >
              {exportingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              <span>এই মারকাযের PDF ডাউনলোড করুন</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">জোন / থানা</label>
            <select
              value={selectedZone}
              onChange={(e) => handleZoneChange(e.target.value)}
              disabled={generating || saving || repairing}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100 disabled:opacity-60"
            >
              {markazData.map((z) => (
                <option key={z.name} value={z.name}>
                  {z.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">তালিকা থেকে মারকায</label>
            <select
              value={isCustomMarkaz ? '' : markazCode}
              onChange={(e) => handleSelectMadrasa(e.target.value)}
              disabled={generating || saving || repairing}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100 disabled:opacity-60"
            >
              {zoneMadrasas.map((m) => (
                <option key={m.code} value={m.code}>
                  {m.code} - {m.name}
                </option>
              ))}
              {isCustomMarkaz && (
                <option value="">কাস্টম মারকায</option>
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">মারকায কোড</label>
            <input
              type="text"
              value={markazCode}
              onChange={(e) => setMarkazCode(e.target.value)}
              placeholder="যেমন: M01"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">মারকাযের নাম</label>
            <input
              type="text"
              value={markazName}
              onChange={(e) => setMarkazName(e.target.value)}
              placeholder="মারকাযের পূর্ণ নাম"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-1">
          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-slate-600 mb-1">পারা গ্রুপ</label>
            <select
              value={paraGroup}
              onChange={(e) => setParaGroup(e.target.value as MarkazParaGroup)}
              disabled={generating || saving || repairing}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100 disabled:opacity-60"
            >
              <optgroup label="দশ পারা">
                {P10_GROUP_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="বিশ পারা">
                {P20_GROUP_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="ত্রিশ পারা">
                {P30_GROUP_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-600 mb-1">
              সেট সংখ্যা (১–১০০)
              {capacityEstimate && (
                <span className="ml-1.5 text-[11px] font-semibold text-teal-700 tabular-nums">
                  · ইউনিক সীমা: {capacityEstimate.recommendedLabel}
                </span>
              )}
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={100}
                value={setCount}
                onChange={(e) =>
                  setSetCount(Math.min(100, Math.max(1, parseInt(e.target.value || '1', 10) || 1)))
                }
                className="w-20 px-2.5 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <div className="flex items-center gap-1">
                {[25, 50, 60, 100].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setSetCount(preset)}
                    className={`px-2 py-2 text-xs font-semibold rounded-lg border transition-colors tabular-nums ${
                      setCount === preset
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {toBanglaDigits(preset)}
                  </button>
                ))}
              </div>
            </div>
            {capacityEstimate && setCount > capacityEstimate.recommendedMax && (
              <p className="mt-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 leading-snug">
                সতর্কতা: এই পারা গ্রুপে শূন্য-ডুপ্লিকেট ধারণক্ষমতা ~{toBanglaDigits(capacityEstimate.recommendedMax)} সেট। {toBanglaDigits(setCount)} সেট চাইলে কিছু প্রশ্ন পুনঃব্যবহার/লাল (Red) হতে পারে।
              </p>
            )}
          </div>

          <div className="md:col-span-5">
            <label className="block text-xs font-medium text-slate-600 mb-1">
              পরীক্ষার শিরোনাম
            </label>
            <input
              type="text"
              value={examTitle}
              onChange={(e) => onExamTitleChange(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
              <span>পৃষ্ঠা: {toBanglaDigits(integrityReport.totalVerifiedPages)} যাচাইকৃত</span>
            </span>
            <span className="tabular-nums">
              লাইন ডেটা: {toBanglaDigits(integrityReport.lineLevelPageCount)} পৃষ্ঠা
            </span>
            {usageStats.lastMarkazId && (
              <span>সর্বশেষ সংরক্ষিত মারকায: {usageStats.lastMarkazId}</span>
            )}
          </div>

          <button
            type="button"
            onClick={handleGenerateMarkaz}
            disabled={generating || saving}
            className="inline-flex items-center gap-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-semibold px-5 py-2.5 rounded-lg transition-colors"
          >
            {generating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{progressText || 'তৈরি হচ্ছে...'}</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>{toBanglaDigits(setCount)} সেট তৈরি ও অডিট করুন</span>
              </>
            )}
          </button>
        </div>

        {pdfProgress && (
          <div className="p-3 bg-teal-50 border border-teal-200 rounded-lg text-xs text-teal-900 flex items-center justify-between gap-2 tabular-nums">
            <span>
              {pdfProgress.status === 'completed'
                ? `PDF সম্পন্ন: ${pdfProgress.exportedFiles.join(', ')}`
                : pdfProgress.status === 'error'
                  ? `PDF ত্রুটি: ${pdfProgress.errorMessage}`
                  : `PDF তৈরি হচ্ছে (${pdfProgress.currentFileName}): ${toBanglaDigits(pdfProgress.overallCompleted)} / ${toBanglaDigits(pdfProgress.overallTotal)}`}
            </span>
          </div>
        )}
      </section>

      {errorMsg && (
        <div className="p-3.5 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {pendingMarkazCheckpoint && (
        <div className="bg-sky-50 border border-sky-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-sky-950">
            <p className="font-semibold">
              একটি অসমাপ্ত মারকায চেকপয়েন্ট পাওয়া গেছে ({pendingMarkazCheckpoint.batchId}):{' '}
              {toBanglaDigits(pendingMarkazCheckpoint.committedDocIds.length)} /{' '}
              {toBanglaDigits(pendingMarkazCheckpoint.items.length)} সংরক্ষিত।
            </p>
          </div>
          <button
            type="button"
            onClick={async () => {
              await clearBulkCheckpoint(pendingMarkazCheckpoint.batchId);
              setPendingMarkazCheckpoint(null);
            }}
            className="text-xs font-semibold text-sky-800 hover:underline self-end sm:self-center"
          >
            চেকপয়েন্ট বাদ দিন
          </button>
        </div>
      )}

      {warningMsg && (
        <div className="p-3.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl text-xs flex flex-wrap items-center justify-between gap-3">
          <span>{warningMsg}</span>
          <div className="flex items-center gap-2">
            {failedSurahsList.length > 0 && (
              <button
                type="button"
                disabled={retryingSurahs}
                onClick={handleRetryFailedSurahs}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white"
              >
                {retryingSurahs ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>ব্যর্থ সূরা পুনরায় লোড করুন</span>
              </button>
            )}
            <button type="button" onClick={() => setWarningMsg(null)}>
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Compact Rule-Based Audit Scorecard */}
      {scorecard && rows.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                অডিট সামারি স্কোরকার্ড (Policy v2.2 · Zero AI)
              </h3>
              <p className="text-xs text-slate-500">
                লাল (Red) প্রশ্নপত্র স্বয়ংক্রিয়ভাবে সর্বোচ্চ ৩ বার পুনরায় তৈরি করে যাচাই করা হয়েছে।
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(['all', 'green', 'yellow', 'red', 'unreviewed', 'reviewed'] as const).map((st) => {
                const count =
                  st === 'all'
                    ? scorecard.totalSets
                    : st === 'green'
                      ? scorecard.greenCount
                      : st === 'yellow'
                        ? scorecard.yellowCount
                        : st === 'red'
                          ? scorecard.redCount
                          : st === 'unreviewed'
                            ? unreviewedCount
                            : reviewedCount;
                const label =
                  st === 'all'
                    ? 'সব'
                    : st === 'green'
                      ? 'সবুজ'
                      : st === 'yellow'
                        ? 'হলুদ'
                        : st === 'red'
                          ? 'লাল'
                          : st === 'unreviewed'
                            ? 'বাকিগুলো'
                            : 'দেখা হয়েছে';
                const activeCls =
                  st === 'reviewed'
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : st === 'unreviewed'
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-slate-900 text-white border-slate-900';
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setAuditFilter(st)}
                    className={`px-2.5 py-1 rounded-lg border font-semibold tabular-nums transition-colors ${
                      auditFilter === st
                        ? activeCls
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {label} ({toBanglaDigits(count)})
                  </button>
                );
              })}
            </div>
          </div>

          {/* Review Progress Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <div className="flex items-center gap-2 tabular-nums">
              <CheckCircle2
                className={`w-4 h-4 ${
                  reviewedCount === rows.length && rows.length > 0
                    ? 'text-emerald-600'
                    : 'text-slate-400'
                }`}
              />
              <span className="font-semibold text-slate-800">
                রিভিউ সম্পন্ন: {toBanglaDigits(reviewedCount)} / {toBanglaDigits(rows.length)}
              </span>
              {lastAutoSavedIso && (
                <span className="text-[11px] text-emerald-700 hidden sm:inline">
                  · ব্রাউজারে অটো-সেভড ✓ ({formatTimeBn(lastAutoSavedIso)})
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {reviewedCount < rows.length && (
                <button
                  type="button"
                  onClick={() => setReviewedIds(new Set(rows.map((r) => r.docId)))}
                  className="text-[11px] font-semibold text-teal-800 hover:underline"
                >
                  সব দেখা হয়েছে
                </button>
              )}
              {reviewedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setReviewedIds(new Set())}
                  className="text-[11px] font-medium text-slate-500 hover:text-slate-800 hover:underline"
                >
                  রিভিউ রিসেট
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs tabular-nums">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-slate-500">মোট সেট</p>
              <p className="text-lg font-bold text-slate-900">
                {toBanglaDigits(scorecard.totalSets)}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
              <p className="text-emerald-700">অন্তঃমারকায ডুপ্লিকেট</p>
              <p className="text-lg font-bold text-emerald-800">
                {toBanglaDigits(scorecard.intraMarkazDuplicates)}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-slate-500">পজিশন অনুপাত</p>
              <p className="font-semibold text-slate-800 mt-1">
                শুরু {toBanglaDigits(scorecard.regionDistributionPct.start)}% · মাঝ{' '}
                {toBanglaDigits(scorecard.regionDistributionPct.middle)}% · শেষ{' '}
                {toBanglaDigits(scorecard.regionDistributionPct.end)}%
              </p>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-slate-500">কঠিনতা ভারসাম্য</p>
              <p className="font-semibold text-slate-800 mt-1">
                সহজ {toBanglaDigits(scorecard.difficultyBalancePct.easy)}% · মধ্যম{' '}
                {toBanglaDigits(scorecard.difficultyBalancePct.medium)}% · কঠিন{' '}
                {toBanglaDigits(scorecard.difficultyBalancePct.hard)}%
              </p>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 col-span-2 lg:col-span-1">
              <p className="text-slate-500">সবচেয়ে বেশি ব্যবহৃত রেঞ্জ</p>
              {scorecard.topReusedRanges.length === 0 ? (
                <p className="font-semibold text-slate-700 mt-1">কোনো পূর্ব-ব্যবহার নেই</p>
              ) : (
                <p className="font-semibold text-slate-800 mt-1 truncate">
                  {scorecard.topReusedRanges
                    .slice(0, 2)
                    .map((r) => `${r.rangeKey} (${toBanglaDigits(r.totalCount)})`)
                    .join(', ')}
                </p>
              )}
            </div>
          </div>

          {/* Anti-Cluster Spread Telemetry + Re-Shuffle Action */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 tabular-nums">
              {scorecard.slotParaCoverage && (
                <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-teal-50 text-teal-800 border border-teal-200 font-medium">
                  পারা কভারেজ: Q1 ({toBanglaDigits(scorecard.slotParaCoverage[0])}) · Q2 ({toBanglaDigits(scorecard.slotParaCoverage[1])}) · Q3 ({toBanglaDigits(scorecard.slotParaCoverage[2])})
                </span>
              )}
              <span
                title={`ন্যূনতম একই-স্লট ব্যবধান: ${toBanglaDigits(scorecard.minConsecutiveSlotGap ?? 0)} পৃষ্ঠা · মধ্যম: ${toBanglaDigits(scorecard.medianConsecutiveSlotGap ?? 0)} পৃষ্ঠা · ৩+ ধারাবাহিক রান: ${toBanglaDigits(scorecard.sequential3Runs ?? 0)}`}
                className={`inline-flex items-center px-2.5 py-1 rounded-full border font-medium ${
                  (scorecard.consecutiveAdjacentPairs ?? 0) === 0
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                পরপর ক্রমিক পেইজ: {toBanglaDigits(scorecard.consecutiveAdjacentPairs ?? 0)}
              </span>
            </div>
            <button
              type="button"
              onClick={handleReshuffleRows}
              disabled={rows.length <= 2 || editingIdx !== null || repairing || saving || generating}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <Shuffle className="w-3.5 h-3.5" />
              <span>ক্রম এলোমেলো করুন</span>
            </button>
          </div>

          {scorecard.surahStartStats && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <p
                className="flex flex-wrap items-center gap-x-2 gap-y-0.5"
                title={scorecard.surahStartStats.shortReason || ''}
              >
                <span className="font-semibold text-slate-800">
                  সূরা-শুরু প্রশ্ন (আয়াত ১):{' '}
                  {toBanglaDigits(scorecard.surahStartStats.actual)} টি
                </span>
                <span className="text-slate-500">
                  (লক্ষ্য: {toBanglaDigits(scorecard.surahStartStats.targetMin)}–
                  {toBanglaDigits(scorecard.surahStartStats.targetMax)} · যোগ্য পুল:{' '}
                  {toBanglaDigits(scorecard.surahStartStats.poolAvailable)})
                </span>
                {scorecard.surahStartStats.shortReason && (
                  <span className="text-amber-700">
                    — {scorecard.surahStartStats.shortReason}
                  </span>
                )}
              </p>
              {((scorecard.shiftedVariantCount ?? 0) > 0 || (scorecard.crossMarkazExactReuseCount ?? 0) > 0) && (
                <p className="text-[11px] text-slate-500 tabular-nums flex flex-wrap items-center gap-2">
                  {(scorecard.shiftedVariantCount ?? 0) > 0 && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 font-medium">
                      শিফটেড ভ্যারিয়েন্ট: {toBanglaDigits(scorecard.shiftedVariantCount ?? 0)} টি
                    </span>
                  )}
                  {(scorecard.crossMarkazExactReuseCount ?? 0) > 0 && (
                    <span>
                      অন্য মারকায পুনঃব্যবহার: {toBanglaDigits(scorecard.crossMarkazExactReuseCount ?? 0)} টি
                    </span>
                  )}
                </p>
              )}
            </div>
          )}

          {/* One-Click Surgical Red & Yellow Auto-Repair Actions */}
          {(redPaperCount > 0 || yellowPaperCount > 0 || repairBanner) && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                {redPaperCount > 0 && (
                  <button
                    type="button"
                    onClick={handleRepairAllRed}
                    disabled={repairing || saving}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-40 transition-colors whitespace-nowrap"
                  >
                    {repairing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wrench className="w-3.5 h-3.5" />}
                    <span>সব লাল ঠিক করুন ({toBanglaDigits(redPaperCount)})</span>
                  </button>
                )}
                {yellowPaperCount > 0 && (
                  <button
                    type="button"
                    onClick={handleRepairAllYellow}
                    disabled={repairing || saving}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-40 transition-colors whitespace-nowrap"
                  >
                    {repairing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wrench className="w-3.5 h-3.5" />}
                    <span>সব হলুদ ঠিক করুন ({toBanglaDigits(yellowPaperCount)})</span>
                  </button>
                )}
                {redPaperCount > 0 && (
                  <button
                    type="button"
                    onClick={handleRemoveUnfixableRed}
                    disabled={repairing || saving}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-white text-red-700 border border-red-200 hover:bg-red-50 disabled:opacity-40 transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>বাকি লালগুলো বাদ দিন</span>
                  </button>
                )}
              </div>
              {repairBanner && (
                <div
                  className={`text-xs rounded-lg border px-3 py-2 flex items-center justify-between gap-2 ${
                    repairBanner.tone === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <span>{repairBanner.text}</span>
                  <button type="button" onClick={() => setRepairBanner(null)}>
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Preview Gate Approval & Save */}
          <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label className="inline-flex items-start sm:items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={approved}
                onChange={(e) => setApproved(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 mt-0.5 sm:mt-0"
              />
              <span>
                আমি এই মারকাযের {toBanglaDigits(rows.length)} টি প্রশ্নপত্রের অডিট ফলাফল যাচাই করেছি ও ক্লাউডে সংরক্ষণ / PDF করার অনুমোদন দিচ্ছি।
              </span>
            </label>

            <div className="flex items-center gap-2">
              {saving ? (
                <button
                  type="button"
                  onClick={() => {
                    stopSaveRef.current = true;
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-lg bg-amber-600 text-white hover:bg-amber-700"
                >
                  <PauseCircle className="w-3.5 h-3.5" />
                  <span>থামান</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSaveMarkazBatch}
                  disabled={!approved || saving || redPaperCount > 0}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 text-white transition-colors whitespace-nowrap"
                >
                  <UploadCloud className="w-4 h-4" />
                  <span>
                    {redPaperCount > 0
                      ? `লাল প্রশ্নপত্র (${toBanglaDigits(redPaperCount)}) — সংরক্ষণ বন্ধ`
                      : 'ক্লাউডে অনুমোদন ও সংরক্ষণ করুন'}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* AI QA Reviewer Actions */}
          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-500">
              AI গুণগত মান যাচাই (ঐচ্ছিক, বেনামি মেট্রিক্স)
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleRunTrimQa}
                disabled={qaLoading || rows.length === 0}
                className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-slate-800 text-white hover:bg-slate-900 disabled:opacity-40 transition-colors whitespace-nowrap"
              >
                {qaLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>{qaLoading ? 'যাচাই হচ্ছে...' : 'সন্দেহজনক ট্রিম যাচাই করুন (AI QA)'}</span>
              </button>
              <button
                type="button"
                onClick={handleRunMarkazAudit}
                disabled={auditLoading || rows.length === 0}
                className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-40 transition-colors whitespace-nowrap"
              >
                {auditLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                <span>{auditLoading ? 'রিপোর্ট তৈরি...' : 'মারকায অডিট রিপোর্ট (AI)'}</span>
              </button>
            </div>
          </div>

          {saveProgress && (
            <div className="space-y-2">
              <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-2.5 flex items-center justify-between tabular-nums">
                <span>
                  সংরক্ষিত: {toBanglaDigits(saveProgress.committedCount)} /{' '}
                  {toBanglaDigits(saveProgress.total)} টি
                  {saveProgress.errors.length > 0 &&
                    ` · ত্রুটিপূর্ণ চাঙ্ক: ${toBanglaDigits(saveProgress.errors.length)}`}
                </span>
                <span className="font-semibold text-teal-800">
                  {toBanglaDigits(
                    Math.round((saveProgress.committedCount / Math.max(1, saveProgress.total)) * 100)
                  )}
                  %
                </span>
              </div>
              {saveProgress.errors.length > 0 && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 space-y-1 max-h-32 overflow-y-auto">
                  {saveProgress.errors.map((err, i) => (
                    <p key={i}>
                      Chunk #{toBanglaDigits(err.chunkIndex + 1)}: {err.error}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {qaError && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-2">
          <span>{qaError}</span>
          <button type="button" onClick={() => setQaError(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {auditReport && (
        <Suspense fallback={null}>
          <MarkazQaPanel report={auditReport} onClose={() => setAuditReport(null)} />
        </Suspense>
      )}

      {/* Generated Sets Table */}
      {rows.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-semibold">
              <tr>
                <th className="px-4 py-3 whitespace-nowrap"># / অডিট</th>
                <th className="px-4 py-3 min-w-[220px]">১ম প্রশ্ন (সহজ)</th>
                <th className="px-4 py-3 min-w-[220px]">২য় প্রশ্ন (মুতাশাবিহাত)</th>
                <th className="px-4 py-3 min-w-[220px]">৩য় প্রশ্ন (ভিন্ন মুতাশাবিহাত)</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">সম্পাদনা</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleRows.map((row) => (
                <MarkazPreviewRow
                  key={row.docId}
                  row={row}
                  isSaved={committedIds.has(row.docId)}
                  isReviewed={reviewedIds.has(row.docId)}
                  isBusy={repairing || saving || generating}
                  qa0={qaResults[`${row.docId}_q0`]}
                  qa1={qaResults[`${row.docId}_q1`]}
                  qa2={qaResults[`${row.docId}_q2`]}
                  onToggleReviewed={toggleReviewed}
                  onRepairRow={stableRepairRow}
                  onEditRow={stableOpenEditor}
                  onApplyQaCut={stableApplyQaCut}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Inline Edit Modal with Live 15-Line Indo-Pak MushafPageViewer */}
      {editingIdx !== null && (() => {
        const activeQ = editQuestions[previewQuestionIdx] || editQuestions[0];
        const parsedActive = parseQuestionRef(activeQ?.surah, activeQ?.ayat, activeQ?.page);
        const activePageNum = parsedActive.printPage || 3;
        const activeSelection: AyahSelectionRange | null =
          parsedActive.surah && parsedActive.fromAyah && parsedActive.toAyah
            ? {
                start: { surah: parsedActive.surah, ayah: parsedActive.fromAyah },
                end: { surah: parsedActive.surah, ayah: parsedActive.toAyah },
              }
            : null;

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-2 sm:p-4">
            <div className="bg-white rounded-xl border border-slate-200 w-full max-w-7xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
              <header className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-3 bg-white">
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-slate-900">
                    সেট #{toBanglaDigits(editingIdx + 1)} — সম্পাদনা ও ১৫-লাইন মুসহাফ ভিউ
                  </h3>
                  <p className="text-xs text-slate-500 truncate">
                    {rows[editingIdx]?.paper.madrasaName || markazName}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowMushafPane((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100 whitespace-nowrap"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>{showMushafPane ? 'মুসহাফ লুকান' : 'মুসহাফ ভিউ দেখান'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={closeEditor}
                    className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg"
                    aria-label="বন্ধ করুন"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </header>

              <main
                className={`p-4 sm:p-5 flex-1 overflow-y-auto grid grid-cols-1 ${
                  showMushafPane ? 'lg:grid-cols-12 gap-4' : ''
                }`}
              >
                {/* Left: Editable Q1/Q2/Q3 Cards */}
                <div
                  className={`${
                    showMushafPane ? 'lg:col-span-6' : ''
                  } space-y-3.5 overflow-y-auto pr-0.5`}
                >
                  {editQuestions.map((q, qIdx) => {
                    const isActive = previewQuestionIdx === qIdx && showMushafPane;
                    return (
                      <div
                        key={q.id}
                        onClick={() => setPreviewQuestionIdx(qIdx)}
                        className={`p-4 border rounded-xl space-y-3 transition-colors cursor-pointer ${
                          isActive
                            ? 'border-teal-500 bg-teal-50/25 ring-1 ring-teal-200'
                            : 'border-slate-200 bg-slate-50/40 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                            <span className="text-xs font-bold text-slate-800">
                              {toBanglaDigits(qIdx + 1)} নং প্রশ্ন
                            </span>
                            {(() => {
                              const parsedHdr = parseQuestionRef(q.surah, q.ayat, q.page);
                              const origGenQ =
                                editingIdx !== null
                                  ? rows[editingIdx]?.generated.selected.questions[qIdx]
                                  : undefined;
                              const hdrPrintPage =
                                parsedHdr.printPage ?? origGenQ?.print_page ?? (q.onlinePage ? q.onlinePage + 1 : undefined);
                              const hdrPara = hdrPrintPage
                                ? getHafeziParaPage(hdrPrintPage)
                                : origGenQ?.online_page
                                  ? getHafeziParaPageFromOnline(origGenQ.online_page)
                                  : null;
                              const hdrStartLine = q.startLine ?? origGenQ?.start_line;
                              const hdrLineCount = origGenQ?.line_count;
                              return (
                                <>
                                  {hdrPara && (
                                    <span className="text-[10px] bg-teal-50 text-teal-800 border border-teal-200 px-1.5 py-0.5 rounded font-semibold">
                                      পারা {toBanglaDigits(hdrPara.para)} · পৃষ্ঠা {toBanglaDigits(hdrPara.pageInPara)}
                                    </span>
                                  )}
                                  {hdrPrintPage && (
                                    <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                                      মোট {toBanglaDigits(hdrPrintPage)}
                                    </span>
                                  )}
                                  {hdrStartLine !== undefined && hdrLineCount !== undefined && (
                                    <span className="text-[10px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">
                                      লাইন {toBanglaDigits(hdrStartLine)} থেকে · {toBanglaDigits(hdrLineCount)} লাইন
                                    </span>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPreviewQuestionIdx(qIdx);
                                setShowMushafPane(true);
                              }}
                              className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-md border ${
                                isActive
                                  ? 'bg-teal-700 text-white border-teal-700'
                                  : 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                              }`}
                            >
                              <BookOpen className="w-3 h-3" />
                              <span>হাফেজী আয়াত আনুন (পেইজ {toBanglaDigits(q.page || '?')})</span>
                            </button>
                            {editPrevTexts[qIdx] !== undefined && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const prevText = editPrevTexts[qIdx];
                                  if (prevText === undefined) return;
                                  setEditQuestions((prev) =>
                                    prev.map((item, idx) =>
                                      idx === qIdx ? { ...item, text: prevText } : item
                                    )
                                  );
                                  setEditPrevTexts((prev) => {
                                    const next = { ...prev };
                                    delete next[qIdx];
                                    return next;
                                  });
                                }}
                                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 px-2 py-1 rounded-md"
                              >
                                <Undo2 className="w-3 h-3" />
                                <span>পূর্বাবস্থা</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const trimmed = smartTrimArabicAyahs(q.text);
                                if (trimmed && trimmed !== q.text) {
                                  setEditPrevTexts((prev) => ({ ...prev, [qIdx]: q.text }));
                                  setEditQuestions((prev) =>
                                    prev.map((item, idx) =>
                                      idx === qIdx ? { ...item, text: trimmed } : item
                                    )
                                  );
                                }
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-teal-800 bg-white border border-teal-200 hover:bg-teal-50 px-2 py-1 rounded-md"
                            >
                              <Scissors className="w-3 h-3" />
                              <span>সংক্ষিপ্ত</span>
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={q.surah}
                            onFocus={() => setPreviewQuestionIdx(qIdx)}
                            onChange={(e) => {
                              const val = e.target.value;
                              setEditQuestions((prev) =>
                                prev.map((item, idx) =>
                                  idx === qIdx ? { ...item, surah: val } : item
                                )
                              );
                            }}
                            placeholder="সূরা"
                            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                          />
                          <input
                            type="text"
                            value={q.ayat}
                            onFocus={() => setPreviewQuestionIdx(qIdx)}
                            onChange={(e) => {
                              const val = e.target.value;
                              setEditQuestions((prev) =>
                                prev.map((item, idx) =>
                                  idx === qIdx ? { ...item, ayat: val } : item
                                )
                              );
                            }}
                            placeholder="আয়াত"
                            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                          />
                          <input
                            type="text"
                            value={q.page}
                            onFocus={() => setPreviewQuestionIdx(qIdx)}
                            onChange={(e) => {
                              const val = e.target.value;
                              setEditQuestions((prev) =>
                                prev.map((item, idx) =>
                                  idx === qIdx ? { ...item, page: val } : item
                                )
                              );
                            }}
                            placeholder="পৃষ্ঠা"
                            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                          />
                        </div>

                        <textarea
                          dir="rtl"
                          rows={3}
                          value={q.text}
                          onFocus={() => setPreviewQuestionIdx(qIdx)}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEditPrevTexts((prev) => {
                              if (!(qIdx in prev)) return prev;
                              const next = { ...prev };
                              delete next[qIdx];
                              return next;
                            });
                            setEditQuestions((prev) =>
                              prev.map((item, idx) =>
                                idx === qIdx ? { ...item, text: val } : item
                              )
                            );
                          }}
                          className="w-full font-arabic text-xl leading-[2] p-2.5 border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                          style={{ letterSpacing: 0 }}
                        />
                      </div>
                    );
                  })}
                </div>

                {/* Right: Live 15-Line Indo-Pak Mushaf Page Viewer */}
                {showMushafPane && (
                  <div className="lg:col-span-6 min-h-[380px]">
                    <MushafPageViewer
                      mushafDataset={mushafDataset}
                      targetPage={activePageNum}
                      initialSelection={activeSelection}
                      initialViewMode="mushaf"
                      selectable
                      showApplyBar
                      defaultUseSmartTrim
                      compact
                      canvasMaxHeightClass="max-h-[44vh]"
                      applyButtonLabel={`${toBanglaDigits(previewQuestionIdx + 1)} নং প্রশ্নে প্রয়োগ করুন`}
                      onApplySelection={handleApplyMushafSelection}
                    />
                  </div>
                )}
              </main>

              <footer className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2 bg-slate-50">
                <button
                  type="button"
                  onClick={closeEditor}
                  className="text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 px-4 py-2 rounded-lg"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  onClick={saveEditor}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 px-4 py-2 rounded-lg"
                >
                  <Play className="w-3 h-3" />
                  <span>পরিবর্তন সংরক্ষণ করুন</span>
                </button>
              </footer>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
