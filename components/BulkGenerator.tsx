import React, { useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  FileDown,
  FileUp,
  Layers,
  Loader2,
  Lock,
  PauseCircle,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Search,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
  UploadCloud,
  X,
} from 'lucide-react';
import { markazData, type Madrasa } from '../utils/madrasaData';
import {
  tajweed1Questions,
  tajweed2Questions,
  masala1Questions,
  masala2Questions,
  tajweedQuestions,
  duaMasalaQuestions,
} from '../utils/questionData';
import { getSurahByNumber, toBanglaDigits } from '../utils/surahData';
import { smartTrimArabicAyahs, smartTrimForExamPaper } from '../utils/arabicTrim';
import {
  getCachedAyahRangeText,
  prefetchSurahs,
} from '../utils/quranApiService';
import {
  getActiveMushafDataset,
  getActiveMutashabihatDataset,
  getHafeziParaPage,
  getHafeziParaPageFromOnline,
  getVerifiedMushafPages,
  importMushafJson,
  importMutashabihatJson,
  loadActiveMushafDataset,
  loadActiveMutashabihatDataset,
  resetMushafDatasetToDefault,
  resetMutashabihatDatasetToDefault,
} from '../utils/mushafDataStore';
import {
  appendToHistoryIndex,
  buildActiveUsageIndex,
  buildHistoryIndex,
  historyRecordsFromActivePapers,
  loadQuestionHistory,
  removePaperFromHistory,
  saveQuestionHistory,
} from '../utils/historyService';
import {
  createPolicyEngineContext,
  decadeModeToDivision,
  generateLockedExamBatch,
  isValidQ1PageStart,
  selectExamPaper,
  type BatchCenterTarget,
  type ExamDivision,
  type SelectedExamPaper,
} from '../utils/questionSelectionEngine';
import { PreFlightGate } from '../src/components/PreFlightGate';
import { MushafPageViewer, type MushafApplyPayload } from './MushafPageViewer';
import { parseQuestionRef, type AyahSelectionRange } from '../utils/mushafLayout';
import {
  DEFAULT_PREFLIGHT_OPTIONS,
  assertPlanIsLockedAndValid,
  type ExamCounts,
  type LockedExamPlan,
  type PreFlightOptions,
} from '../src/lib/examPreFlightEngine';
import {
  assertPaperFollowsThreeThirdsAndOrder,
  buildAllDivisionSegments,
} from '../src/lib/divisionSegments';
import { validatePapersBeforePrint } from '../utils/printValidation';
import {
  makeDeterministicPaperId,
  saveQuestionPapersBatchChunked,
  type BulkSaveProgress,
  type PaperInput,
} from '../utils/questionService';
import {
  clearBulkCheckpoint,
  loadBulkCheckpoint,
  saveBulkCheckpoint,
  type BulkCheckpoint,
  type BulkDraftItem,
} from '../utils/bulkCheckpointStore';
import type {
  CustomQuestion,
  DecadeMode,
  DifficultyLevel,
  MushafDataset,
  MutashabihatDataset,
  QuranQuestion,
  SavedQuestionPaper,
  VerificationPolicy,
} from '../types';
import { MarkazGeneratorPanel } from './MarkazGeneratorPanel';
import {
  applyTrimSuggestionSafely,
  generateMarkazAuditReport,
  reviewSuspiciousTrims,
  type MarkazAuditMetrics,
  type MarkazAuditReport,
  type TrimQaInputItem,
  type TrimQaResult,
} from '../src/utils/qaReviewerClient';
const BatchPdfModal = lazy(() => import('./BatchPdfModal'));
const MarkazQaPanel = lazy(() => import('../src/components/MarkazQaPanel'));

interface BulkGeneratorProps {
  ownerId: string;
  activePapers?: SavedQuestionPaper[];
  activePapersLoaded?: boolean;
  activePapersError?: string | null;
  onRefreshActivePapers?: () => Promise<void>;
  customQuestions: CustomQuestion[];
  onBatchSaved: (savedCount: number) => void;
  onOpenQuestionBank: () => void;
}

interface FlatCenter {
  code: string;
  name: string;
  markaz: string;
}

type BankAssignMode = 'rotate' | 'random' | 'fixed';

interface DivisionOption {
  value: ExamDivision;
  label: string;
  marhala: string;
  paraGroup: string;
  legacyDecadeMode: DecadeMode;
}

const DIVISION_OPTIONS: DivisionOption[] = [
  {
    value: 'p10_b1',
    label: '১০ পারা — ১ম ব্লক (পারা ১–১০)',
    marhala: 'দশ পারা',
    paraGroup: '১-১০',
    legacyDecadeMode: '1-10',
  },
  {
    value: 'p10_b2',
    label: '১০ পারা — ২য় ব্লক (পারা ১১–২০)',
    marhala: 'দশ পারা',
    paraGroup: '১১-২০',
    legacyDecadeMode: '11-20',
  },
  {
    value: 'p10_b3',
    label: '১০ পারা — ৩য় ব্লক (পারা ২১–৩০)',
    marhala: 'দশ পারা',
    paraGroup: '২১-৩০',
    legacyDecadeMode: '21-30',
  },
  {
    value: 'p20_12',
    label: '২০ পারা — ব্লক ১+২ (পারা ১–২০ · ২:১ / ১:২)',
    marhala: 'বিশ পারা',
    paraGroup: '১-২০',
    legacyDecadeMode: '1-10',
  },
  {
    value: 'p20_23',
    label: '২০ পারা — ব্লক ২+৩ (পারা ১১–৩০ · ২:১ / ১:২)',
    marhala: 'বিশ পারা',
    paraGroup: '১১-৩০',
    legacyDecadeMode: '11-20',
  },
  {
    value: 'p20_13',
    label: '২০ পারা — ব্লক ১+৩ (পারা ১–১০ ও ২১–৩০ · ২:১ / ১:২)',
    marhala: 'বিশ পারা',
    paraGroup: '১-১০ - ২১-৩০',
    legacyDecadeMode: '1-10',
  },
  {
    value: 'p30',
    label: '৩০ পারা — তিন দশক একত্রে (পারা ১–৩০)',
    marhala: 'ত্রিশ পারা',
    paraGroup: '১-৩০',
    legacyDecadeMode: 'all_three',
  },
];

const DIFFICULTY_BADGE: Record<
  DifficultyLevel,
  { label: string; cls: string }
> = {
  easy: { label: 'সহজ', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  medium: { label: 'মধ্যম', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  hard: { label: 'কঠিন', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
};

const REGION_LABEL: Record<string, string> = {
  start: 'শুরু (১–৫)',
  middle: 'মাঝ (৬–১০)',
  end: 'শেষ (১১–১৫)',
};

const ZERO_EXAM_COUNTS: ExamCounts = {
  p10_b1: 0,
  p10_b2: 0,
  p10_b3: 0,
  p20_12: 0,
  p20_23: 0,
  p20_13: 0,
  p30: 0,
};

const DIVISION_KEYS: ExamDivision[] = [
  'p10_b1',
  'p10_b2',
  'p10_b3',
  'p20_12',
  'p20_23',
  'p20_13',
  'p30',
];

const DIVISION_SHORT_LABEL: Record<ExamDivision, string> = {
  p10_b1: '১–১০',
  p10_b2: '১১–২০',
  p10_b3: '২১–৩০',
  p20_12: '১–২০',
  p20_23: '১১–৩০',
  p20_13: '১–১০ ও ২১–৩০',
  p30: '১–৩০',
};

function sumRowCounts(row?: ExamCounts): number {
  if (!row) return 0;
  return (
    row.p10_b1 +
    row.p10_b2 +
    row.p10_b3 +
    row.p20_12 +
    row.p20_23 +
    row.p20_13 +
    row.p30
  );
}

const PREVIEW_PAGE_SIZE = 25;
const QUOTA_PAGE_SIZE = 30;

const BulkGenerator: React.FC<BulkGeneratorProps> = ({
  ownerId,
  activePapers,
  activePapersLoaded = true,
  activePapersError = null,
  onRefreshActivePapers,
  customQuestions,
  onBatchSaved,
  onOpenQuestionBank,
}) => {
  // Generator mode: Markaz-first deterministic generator is default; advanced Pre-Flight v2.0 stays accessible
  const [generatorMode, setGeneratorMode] = useState<'markaz' | 'advanced'>('markaz');

  // Active datasets
  const [mushafDataset, setMushafDataset] = useState<MushafDataset>(() =>
    getActiveMushafDataset()
  );
  const [mutashabihatDataset, setMutashabihatDataset] = useState<MutashabihatDataset>(() =>
    getActiveMutashabihatDataset()
  );

  // Dynamically load full 610-page 15-line Mushaf + verified 787-entry Mutashabihat DB chunks on mount
  useEffect(() => {
    let mounted = true;
    Promise.all([loadActiveMushafDataset(), loadActiveMutashabihatDataset()])
      .then(([fullMushaf, mutDb]) => {
        if (!mounted) return;
        setMushafDataset(fullMushaf);
        setAllowSampleLines(!fullMushaf.verified);
        setMutashabihatDataset(mutDb);
      })
      .catch(() => {
        // Fallback to synchronous sample dataset already in state
      });
    return () => {
      mounted = false;
    };
  }, []);
  const verifiedPageCount = useMemo(() => getVerifiedMushafPages(true).length, []);
  const [showDataImport, setShowDataImport] = useState(false);
  const [dataImportMsg, setDataImportMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Verification policy automatically defaults to verified_only when verified Mushaf lines are loaded,
  // or allow_sample when using the built-in 18-page sample Mushaf line dataset.
  const [allowSampleLines, setAllowSampleLines] = useState<boolean>(
    () => !mushafDataset.verified
  );

  // Configuration controls & Policy v2.0 Pre-Flight state
  const [examTitle, setExamTitle] = useState('বার্ষিক কেন্দ্রীয় পরীক্ষা — ১৪৪৭ হিজরী');
  const [counts, setCounts] = useState<ExamCounts>({
    p10_b1: 0,
    p10_b2: 0,
    p10_b3: 0,
    p20_12: 0,
    p20_23: 0,
    p20_13: 0,
    p30: 0,
  });
  const [preFlightOptions, setPreFlightOptions] = useState<PreFlightOptions>(
    DEFAULT_PREFLIGHT_OPTIONS
  );
  const [lockedPlan, setLockedPlan] = useState<LockedExamPlan | null>(null);
  const [generatedPlanSignature, setGeneratedPlanSignature] = useState<string>('');

  // Built-in centers flattened
  const builtInCenters: FlatCenter[] = useMemo(
    () =>
      markazData.flatMap((m) =>
        m.madrasas.map((mad: Madrasa) => ({
          code: mad.code,
          name: mad.name,
          markaz: m.name,
        }))
      ),
    []
  );

  const [customCenterText, setCustomCenterText] = useState('');
  const [showCustomCenterBox, setShowCustomCenterBox] = useState(false);
  const [markazQuotas, setMarkazQuotas] = useState<Record<string, ExamCounts>>({});
  const [quotaPage, setQuotaPage] = useState(1);

  const importedParsed = useMemo(() => {
    if (!customCenterText.trim()) return { centers: [] as FlatCenter[], quotas: {} as Record<string, ExamCounts> };
    const lines = customCenterText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const parsedCenters: FlatCenter[] = [];
    const parsedQuotas: Record<string, ExamCounts> = {};
    lines.forEach((line, idx) => {
      const parts = line.split(',').map((p) => p.trim());
      const code = parts[0] || `C${idx + 1}`;
      const name = parts.length >= 2 ? parts[1] : parts[0];
      const zone = parts.length >= 3 && parts[2] ? parts[2] : 'কাস্টম জোন';
      parsedCenters.push({ code, name, markaz: zone });
      if (parts.length >= 4) {
        const num = (i: number) => Math.max(0, parseInt(parts[i] || '0', 10) || 0);
        parsedQuotas[code] = {
          p10_b1: num(3),
          p10_b2: num(4),
          p10_b3: num(5),
          p20_12: num(6),
          p20_23: num(7),
          p20_13: num(8),
          p30: num(9),
        };
      }
    });
    return { centers: parsedCenters.slice(0, 3000), quotas: parsedQuotas };
  }, [customCenterText]);

  const importedCenters = importedParsed.centers;

  const allAvailableCenters = useMemo(
    () => (importedCenters.length > 0 ? importedCenters : builtInCenters),
    [importedCenters, builtInCenters]
  );

  const [centerSearch, setCenterSearch] = useState('');
  const [centerMarkazFilter, setCenterMarkazFilter] = useState('');
  const [selectedCenterCodes, setSelectedCenterCodes] = useState<Set<string>>(
    () => new Set(builtInCenters.map((c) => c.code))
  );

  // Sync selection & CSV quotas when switching between built-in and imported center list
  useEffect(() => {
    setSelectedCenterCodes(new Set(allAvailableCenters.map((c) => c.code)));
    setQuotaPage(1);
    if (Object.keys(importedParsed.quotas).length > 0) {
      setMarkazQuotas(importedParsed.quotas);
      const nextTotals: ExamCounts = { ...ZERO_EXAM_COUNTS };
      for (const c of importedParsed.centers) {
        const q = importedParsed.quotas[c.code];
        if (!q) continue;
        DIVISION_KEYS.forEach((k) => {
          nextTotals[k] += q[k];
        });
      }
      setCounts(nextTotals);
      setLockedPlan(null);
    }
  }, [allAvailableCenters, importedParsed]);

  // Tajweed & Dua/Masala auto-assignment rules
  const [autoAssignBank, setAutoAssignBank] = useState<boolean>(true);
  const [tajweedPerPaper, setTajweedPerPaper] = useState<number>(2);
  const [duaMasalaPerPaper, setDuaMasalaPerPaper] = useState<number>(2);
  const [bankAssignMode, setBankAssignMode] = useState<BankAssignMode>('rotate');

  // Draft & Preview states
  const [batchId, setBatchId] = useState<string>('');
  const [draftItems, setDraftItems] = useState<BulkDraftItem[]>([]);
  const [generating, setGenerating] = useState(false);
  const [genProgressText, setGenProgressText] = useState('');
  const [genError, setGenError] = useState<string | null>(null);
  const [apiWarning, setApiWarning] = useState<string | null>(null);
  // W6: Track failed surahs for targeted retry without overwriting manual edits
  const [failedSurahsList, setFailedSurahsList] = useState<number[]>([]);
  const [retryingSurahs, setRetryingSurahs] = useState(false);

  // Preview table controls
  const [previewSearch, setPreviewSearch] = useState('');
  const [previewPage, setPreviewPage] = useState(1);
  const [randomSampleActive, setRandomSampleActive] = useState(false);
  const [randomSampleSize, setRandomSampleSize] = useState<number>(25);
  const [randomSampleIndices, setRandomSampleIndices] = useState<number[]>([]);

  // Single paper inline edit modal
  const [editingItemIndex, setEditingItemIndex] = useState<number | null>(null);
  const [editDraftPaper, setEditDraftPaper] = useState<PaperInput | null>(null);
  const [previewQuestionIdx, setPreviewQuestionIdx] = useState<number>(0);
  const [showMushafPane, setShowMushafPane] = useState<boolean>(true);
  const [bulkEditPrevTexts, setBulkEditPrevTexts] = useState<Record<number, string>>({});

  // AI QA Reviewer state (Free-Tier safe, optional, non-breaking)
  const [qaLoading, setQaLoading] = useState(false);
  const [qaError, setQaError] = useState<string | null>(null);
  const [qaResults, setQaResults] = useState<Record<string, TrimQaResult>>({});
  const [qaTokenLookup, setQaTokenLookup] = useState<
    Record<string, { itemIndex: number; qIdx: number; tokens: string[] }>
  >({});
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditReport, setAuditReport] = useState<MarkazAuditReport | null>(null);
  const [isBatchPdfOpen, setBatchPdfOpen] = useState(false);

  // Approval & Chunked Save states
  const [approvedToSave, setApprovedToSave] = useState(false);
  const [chunkSize, setChunkSize] = useState<number>(50);
  const [saving, setSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState<BulkSaveProgress | null>(null);
  const [committedDocIds, setCommittedDocIds] = useState<Set<string>>(new Set());
  const stopSaveRef = useRef(false);

  // Saved Checkpoint resume banner
  const [pendingCheckpoint, setPendingCheckpoint] = useState<BulkCheckpoint | null>(null);

  useEffect(() => {
    let active = true;
    loadBulkCheckpoint(ownerId).then((cp) => {
      if (active && cp && cp.items.length > 0 && cp.committedDocIds.length < cp.items.length) {
        setPendingCheckpoint(cp);
      }
    });
    return () => {
      active = false;
    };
  }, [ownerId]);

  // Combined Tajweed & Dua/Masala pools
  const mergedTajweedPool = useMemo(
    () => [
      ...customQuestions
        .filter((q) => q.category === 'tajweed')
        .map((q) => ({ id: q.id, text: q.text })),
      ...tajweedQuestions.map((q) => ({ id: q.id, text: q.text })),
    ],
    [customQuestions]
  );

  const mergedDuaMasalaPool = useMemo(
    () => [
      ...customQuestions
        .filter((q) => q.category === 'dua' || q.category === 'masala')
        .map((q) => ({
          id: q.id,
          type: (q.category === 'dua' ? 'দোয়া' : 'মাসআলা') as 'দোয়া' | 'মাসআলা',
          text: q.text,
        })),
      ...duaMasalaQuestions.map((q) => ({ id: q.id, type: q.type, text: q.text })),
    ],
    [customQuestions]
  );

  const filteredCenters = useMemo(() => {
    const q = centerSearch.trim().toLowerCase();
    return allAvailableCenters.filter((c) => {
      const matchMarkaz = !centerMarkazFilter || c.markaz === centerMarkazFilter;
      const matchQuery =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.markaz.toLowerCase().includes(q);
      return matchMarkaz && matchQuery;
    });
  }, [allAvailableCenters, centerSearch, centerMarkazFilter]);

  const markazFilterOptions = useMemo(
    () => Array.from(new Set(allAvailableCenters.map((c) => c.markaz))),
    [allAvailableCenters]
  );

  const selectedCentersList = useMemo(
    () => allAvailableCenters.filter((c) => selectedCenterCodes.has(c.code)),
    [allAvailableCenters, selectedCenterCodes]
  );

  const aggregatedQuotaCounts: ExamCounts = useMemo(() => {
    const totals: ExamCounts = { ...ZERO_EXAM_COUNTS };
    for (const c of selectedCentersList) {
      const row = markazQuotas[c.code];
      if (!row) continue;
      DIVISION_KEYS.forEach((k) => {
        totals[k] += row[k];
      });
    }
    return totals;
  }, [selectedCentersList, markazQuotas]);

  const totalAssignedQuota = useMemo(
    () => sumRowCounts(aggregatedQuotaCounts),
    [aggregatedQuotaCounts]
  );

  const quotasMatchPlanCounts = useMemo(
    () =>
      totalAssignedQuota === 0 ||
      DIVISION_KEYS.every((k) => aggregatedQuotaCounts[k] === counts[k]),
    [totalAssignedQuota, aggregatedQuotaCounts, counts]
  );

  const syncPreFlightFromQuotas = (
    nextQuotas: Record<string, ExamCounts>,
    nextSelected = selectedCenterCodes
  ) => {
    const totals: ExamCounts = { ...ZERO_EXAM_COUNTS };
    for (const c of allAvailableCenters) {
      if (!nextSelected.has(c.code)) continue;
      const row = nextQuotas[c.code];
      if (!row) continue;
      DIVISION_KEYS.forEach((k) => {
        totals[k] += row[k];
      });
    }
    setCounts(totals);
    setLockedPlan(null);
  };

  const handleQuotaCellChange = (code: string, divKey: ExamDivision, rawVal: string) => {
    const val = Math.max(0, parseInt(rawVal || '0', 10) || 0);
    const nextSelected = new Set(selectedCenterCodes);
    if (val > 0) nextSelected.add(code);
    const prevRow = markazQuotas[code] || ZERO_EXAM_COUNTS;
    const nextQuotas = {
      ...markazQuotas,
      [code]: { ...prevRow, [divKey]: val },
    };
    setSelectedCenterCodes(nextSelected);
    setMarkazQuotas(nextQuotas);
    syncPreFlightFromQuotas(nextQuotas, nextSelected);
  };

  const handleClearAllQuotas = () => {
    setMarkazQuotas({});
    setCounts({ ...ZERO_EXAM_COUNTS });
    setLockedPlan(null);
  };

  const totalQuotaPages = Math.max(1, Math.ceil(filteredCenters.length / QUOTA_PAGE_SIZE));
  const pagedQuotaCenters = useMemo(() => {
    const safePage = Math.min(quotaPage, totalQuotaPages);
    const start = (safePage - 1) * QUOTA_PAGE_SIZE;
    return filteredCenters.slice(start, start + QUOTA_PAGE_SIZE);
  }, [filteredCenters, quotaPage, totalQuotaPages]);

  const totalPapersFromCounts = useMemo(
    () =>
      counts.p10_b1 +
      counts.p10_b2 +
      counts.p10_b3 +
      counts.p20_12 +
      counts.p20_23 +
      counts.p20_13 +
      counts.p30,
    [counts]
  );

  const primaryDecadeMode: DecadeMode = useMemo(() => {
    const active = DIVISION_OPTIONS.find((d) => counts[d.value] > 0);
    return active ? active.legacyDecadeMode : 'all_three';
  }, [counts]);

  // Helper to pick Tajweed & Dua/Masala items for paper index
  const pickBankItems = (paperIdx: number) => {
    if (!autoAssignBank) {
      return {
        tajweedQuestionIds: [],
        tajweedSnapshot: [],
        duaMasalaQuestionIds: [],
        duaMasalaSnapshot: [],
      };
    }

    const pickFromSlot = <T extends { id: string }>(pool: T[], salt: number): T | undefined => {
      if (pool.length === 0) return undefined;
      if (bankAssignMode === 'fixed') return pool[0];
      const offset =
        bankAssignMode === 'random'
          ? Math.abs((paperIdx * 2654435761 + salt) % pool.length)
          : paperIdx % pool.length;
      return pool[offset];
    };

    const pickSlice = <T extends { id: string }>(pool: T[], count: number, salt: number): T[] => {
      if (pool.length === 0 || count <= 0) return [];
      const take = Math.min(count, pool.length);
      if (bankAssignMode === 'fixed') {
        return pool.slice(0, take);
      }
      const chosen: T[] = [];
      const startOffset =
        bankAssignMode === 'random'
          ? Math.abs((paperIdx * 2654435761 + salt) % pool.length)
          : (paperIdx * take) % pool.length;
      for (let k = 0; k < take; k++) {
        chosen.push(pool[(startOffset + k) % pool.length]);
      }
      return chosen;
    };

    // তাজবীদ ১ -> ১ নং, তাজবীদ ২ -> ২ নং; মাসায়েল ১ -> ১ নং, মাসায়েল ২ -> ২ নং
    const tPicked =
      tajweedPerPaper === 2
        ? [pickFromSlot(tajweed1Questions, 17), pickFromSlot(tajweed2Questions, 31)].filter(
            (x): x is (typeof tajweed1Questions)[number] => Boolean(x)
          )
        : tajweedPerPaper === 1
          ? [pickFromSlot(tajweed1Questions, 17)].filter(
              (x): x is (typeof tajweed1Questions)[number] => Boolean(x)
            )
          : pickSlice(mergedTajweedPool, tajweedPerPaper, 17);

    const dmPicked =
      duaMasalaPerPaper === 2
        ? [pickFromSlot(masala1Questions, 53), pickFromSlot(masala2Questions, 71)].filter(
            (x): x is (typeof masala1Questions)[number] => Boolean(x)
          )
        : duaMasalaPerPaper === 1
          ? [pickFromSlot(masala1Questions, 53)].filter(
              (x): x is (typeof masala1Questions)[number] => Boolean(x)
            )
          : pickSlice(mergedDuaMasalaPool, duaMasalaPerPaper, 53);

    return {
      tajweedQuestionIds: tPicked.map((i) => i.id),
      tajweedSnapshot: tPicked.map((i) => ({ id: i.id, text: i.text })),
      duaMasalaQuestionIds: dmPicked.map((i) => i.id),
      duaMasalaSnapshot: dmPicked.map((i) => ({
        id: i.id,
        type: 'type' in i ? i.type : 'মাসআলা',
        text: i.text,
      })),
    };
  };

  // Convert SelectedExamPaper to PaperInput + preview meta
  const buildDraftItem = (
    index: number,
    newBatchId: string,
    target: BatchCenterTarget,
    selected: SelectedExamPaper,
    seedUsed: number,
    seenOpeningPrefixes?: string[]
  ): BulkDraftItem => {
    const resolvedDivision = target.division ?? selected.division;
    if (resolvedDivision && lockedPlan) {
      const segs = buildAllDivisionSegments(lockedPlan.eligibleRange);
      assertPaperFollowsThreeThirdsAndOrder(
        resolvedDivision,
        [
          selected.questions[0].online_page,
          selected.questions[1].online_page,
          selected.questions[2].online_page,
        ],
        segs
      );
    }

    let hasSpoilerConflict = false;
    const quranQuestions: QuranQuestion[] = selected.questions.map((q, qIdx) => {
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
        hasSpoilerConflict = true;
      }
      if (seenOpeningPrefixes && trimmed?.openingPhrase) {
        seenOpeningPrefixes.push(trimmed.openingPhrase);
      }
      return {
        id: qIdx + 1,
        surah: String(q.surah_number),
        ayat: q.ayat_range_label,
        page: String(q.print_page ?? q.online_page),
        onlinePage: q.online_page,
        startLine: q.start_line,
        batchId: selected.history_records[qIdx]?.batch_id || newBatchId,
        mutashabihatIds: q.mutashabihat.map((m) => m.id),
        text:
          trimmed?.text ||
          `[সূরা ${toBanglaDigits(q.surah_number)}, আয়াত ${toBanglaDigits(q.ayat_range_label)} — আরবি টেক্সট লোড হয়নি]`,
      };
    });

    const bank = pickBankItems(index);
    const paper: PaperInput = {
      marhala: target.marhala,
      paraGroup: target.paraGroup,
      markaz: target.markaz,
      madrasa: target.examCenterCode,
      madrasaName: target.examCenterName,
      examTitle: examTitle.trim(),
      quranQuestions,
      ...bank,
    };

    const [q1, q2, q3] = selected.questions;
    const formatRef = (q: SelectedExamPaper['questions'][number]) => {
      const sInfo = getSurahByNumber(q.surah_number);
      const sName = sInfo ? sInfo.nameBn : `সূরা ${toBanglaDigits(q.surah_number)}`;
      return `${sName} (${toBanglaDigits(q.surah_number)}:${toBanglaDigits(q.ayat_range_label)})`;
    };

    const mutCount = q2.mutashabihat.length + q3.mutashabihat.length;
    const baseMutNote =
      q2.mutashabihat[0]?.note_bn || q3.mutashabihat[0]?.note_bn || undefined;
    const spoilerWarn = hasSpoilerConflict
      ? 'মুতাশাবিহাত অংশ শুরু/শেষের খুব কাছাকাছি — প্রিভিউ যাচাই করুন'
      : undefined;
    const mutNote = spoilerWarn
      ? baseMutNote
        ? `${baseMutNote} · ${spoilerWarn}`
        : spoilerWarn
      : baseMutNote;

    const docId = makeDeterministicPaperId(newBatchId, index, target.examCenterCode, ownerId);
    const taggedHistoryRecords = selected.history_records.map((rec) => ({
      ...rec,
      paper_id: docId,
    }));

    return {
      index,
      docId,
      paper,
      meta: {
        decadeMode: target.decadeMode,
        examCenterCode: target.examCenterCode,
        examCenterName: target.examCenterName,
        markaz: target.markaz,
        marhala: target.marhala,
        paraGroup: target.paraGroup,
        q1Summary: formatRef(q1),
        q2Summary: formatRef(q2),
        q3Summary: formatRef(q3),
        q1PrintPage: q1.print_page ?? q1.online_page,
        q2PrintPage: q2.print_page ?? q2.online_page,
        q3PrintPage: q3.print_page ?? q3.online_page,
        q1Lines: q1.line_count,
        q2Lines: q2.line_count,
        q3Lines: q3.line_count,
        difficultyProfile: selected.difficulty_profile.join(' → '),
        mutashabihatCount: mutCount,
        mutashabihatNote: mutNote,
        verificationStatus: q1.verification_status,
        seedUsed,
        historyRecords: taggedHistoryRecords,
      },
    };
  };

  // Generate Batch Preview (chunked asynchronously so 3,000 papers never freeze UI)
  const handleGenerateBatch = async () => {
    setGenError(null);
    setApiWarning(null);
    setApprovedToSave(false);
    setSaveProgress(null);
    setCommittedDocIds(new Set());
    setRandomSampleActive(false);

    if (!activePapersLoaded) {
      setGenError(
        activePapersError ||
          'সক্রিয় প্রশ্নপত্রের সম্পূর্ণ তালিকা এখনো লোড হয়নি। অনুগ্রহ করে কয়েক সেকেন্ড অপেক্ষা করুন।'
      );
      return;
    }

    if (selectedCentersList.length === 0) {
      setGenError('অন্তত একটি মারকায নির্বাচন করুন।');
      return;
    }

    // লক করা না থাকলে বা সংখ্যা বদলে গেলে এখানেই থেমে যাবে
    try {
      assertPlanIsLockedAndValid(lockedPlan, counts, preFlightOptions);
    } catch (err: any) {
      setGenError(
        err?.message ||
          'PREFLIGHT_NOT_LOCKED: প্রশ্ন তৈরি শুরুর আগে প্রি-ফ্লাইট প্ল্যান কনফার্ম ও লক করতে হবে।'
      );
      return;
    }

    const verificationPolicy: VerificationPolicy = allowSampleLines
      ? 'allow_sample'
      : 'verified_only';

    setGenerating(true);
    setGenProgressText('Policy v2.0 ক্যান্ডিডেট ইনডেক্স প্রস্তুত হচ্ছে...');

    try {
      const ctx = createPolicyEngineContext(mushafDataset, mutashabihatDataset, {
        verificationPolicy,
      });

      const newBatchId = `bulk_${Date.now()}`;
      // Policy v2.2: compute active usage strictly from currently active (non-deleted) papers
      const existingHistory = activePapers
        ? historyRecordsFromActivePapers(activePapers)
        : loadQuestionHistory();
      const baseSeed = Math.floor(Date.now() % 1000000);

      // Build target centers strictly from examiner's per-Markaz × Marhala/Para-Group quotas when set
      // (falls back to round-robin only if all Markaz quota cells are 0).
      const targets: BatchCenterTarget[] = [];
      if (totalAssignedQuota > 0) {
        if (!DIVISION_KEYS.every((k) => aggregatedQuotaCounts[k] === lockedPlan.counts[k])) {
          setGenerating(false);
          setGenError(
            'মারকাযভিত্তিক কোটার যোগফল ও Pre-Flight লক করা সংখ্যা মিলছে না। "কোটা থেকে সিঙ্ক করুন" ক্লিক করে পুনরায় লক করুন।'
          );
          return;
        }
        for (const divOpt of DIVISION_OPTIONS) {
          for (const src of selectedCentersList) {
            const qty = markazQuotas[src.code]?.[divOpt.value] || 0;
            for (let s = 1; s <= qty; s++) {
              targets.push({
                examCenterCode: qty > 1 ? `${src.code}_${divOpt.value}_S${s}` : src.code,
                examCenterName: qty > 1 ? `${src.name} (সেট ${toBanglaDigits(s)})` : src.name,
                markaz: src.markaz,
                marhala: divOpt.marhala,
                paraGroup: divOpt.paraGroup,
                decadeMode: divOpt.legacyDecadeMode,
                division: divOpt.value,
              });
            }
          }
        }
      } else {
        let globalIdx = 0;
        for (const divOpt of DIVISION_OPTIONS) {
          const divCount = lockedPlan.counts[divOpt.value];
          for (let k = 0; k < divCount; k++) {
            const src = selectedCentersList[globalIdx % selectedCentersList.length];
            const round = Math.floor(globalIdx / selectedCentersList.length) + 1;
            const multiSetSuffix =
              lockedPlan.totalPapers > selectedCentersList.length
                ? ` (সেট ${toBanglaDigits(round)})`
                : '';
            targets.push({
              examCenterCode:
                lockedPlan.totalPapers > selectedCentersList.length
                  ? `${src.code}_S${round}`
                  : src.code,
              examCenterName: `${src.name}${multiSetSuffix}`,
              markaz: src.markaz,
              marhala: divOpt.marhala,
              paraGroup: divOpt.paraGroup,
              decadeMode: divOpt.legacyDecadeMode,
              division: divOpt.value,
            });
            globalIdx++;
          }
        }
      }

      setGenProgressText(
        `Pre-Flight Lock অনুযায়ী ${toBanglaDigits(targets.length)} টি প্রশ্নপত্র নির্বাচন চলছে...`
      );
      await new Promise((r) => setTimeout(r, 0));

      const { papers: selectedPapers } = generateLockedExamBatch(
        ctx,
        lockedPlan,
        counts,
        preFlightOptions,
        targets,
        {
          verificationPolicy,
          baseSeed,
          batchId: newBatchId,
          initialHistory: existingHistory,
        }
      );

      const rawSelections: Array<{
        index: number;
        target: BatchCenterTarget;
        selected: SelectedExamPaper;
        seedUsed: number;
      }> = [];
      const usedSurahs = new Set<number>();

      selectedPapers.forEach((selected, i) => {
        selected.questions.forEach((q) => usedSurahs.add(q.surah_number));
        rawSelections.push({
          index: i,
          target: targets[i],
          selected,
          seedUsed: baseSeed + i,
        });
      });

      // Fetch unique surahs once from api.alquran.cloud (bounded concurrency + automatic retry pass)
      const uniqueSurahList = Array.from(usedSurahs);
      setGenProgressText(
        `ইন্দোপাক আরবি আয়াত লোড হচ্ছে (${toBanglaDigits(uniqueSurahList.length)} টি সূরা)...`
      );
      let { failedSurahs } = await prefetchSurahs(uniqueSurahList, 4, (loaded, total) => {
        if (total > 0) {
          setGenProgressText(
            `আরবি সূরা লোড হচ্ছে: ${toBanglaDigits(loaded)} / ${toBanglaDigits(total)}...`
          );
        }
      });

      if (failedSurahs.length > 0) {
        setGenProgressText(
          `বাদ পড়া ${toBanglaDigits(failedSurahs.length)} টি সূরা পুনরায় লোড হচ্ছে...`
        );
        const retryResult = await prefetchSurahs(failedSurahs, 2);
        failedSurahs = retryResult.failedSurahs;
      }

      setFailedSurahsList(failedSurahs);
      if (failedSurahs.length > 0) {
        setApiWarning(
          `ইন্টারনেট বা API সমস্যার কারণে ${toBanglaDigits(failedSurahs.length)} টি সূরার আরবি টেক্সট লোড করা যায়নি (সূরা: ${failedSurahs.map((s) => toBanglaDigits(s)).join(', ')})। সেভ বা PDF করার আগে "ব্যর্থ সূরা পুনরায় লোড করুন" বাটনে ক্লিক করুন।`
        );
      }

      setGenProgressText('স্মার্ট অটো-ট্রিম (৮+৬), প্রিফিক্স কলিশন ও স্পয়লার গার্ড প্রয়োগ হচ্ছে...');
      const SLICE = 200;
      const seenOpeningPrefixes: string[] = [];
      const builtItems: BulkDraftItem[] = [];
      for (let start = 0; start < rawSelections.length; start += SLICE) {
        const end = Math.min(start + SLICE, rawSelections.length);
        for (let i = start; i < end; i++) {
          const item = rawSelections[i];
          builtItems.push(
            buildDraftItem(
              item.index,
              newBatchId,
              item.target,
              item.selected,
              item.seedUsed,
              seenOpeningPrefixes
            )
          );
        }
        await new Promise((r) => setTimeout(r, 0));
      }

      setBatchId(newBatchId);
      setGeneratedPlanSignature(lockedPlan.signature);
      setDraftItems(builtItems);
      setPreviewPage(1);

      // Persist initial draft checkpoint (C6: surface write failures)
      const initCpRes = await saveBulkCheckpoint({
        batchId: newBatchId,
        ownerId,
        createdAtIso: new Date().toISOString(),
        updatedAtIso: new Date().toISOString(),
        approved: false,
        decadeMode: primaryDecadeMode,
        examTitle: examTitle.trim(),
        items: builtItems,
        committedDocIds: [],
        failedChunks: [],
      });
      if (!initCpRes.saved || initCpRes.error) {
        setApiWarning(
          initCpRes.error || 'ড্রাফট চেকপয়েন্ট সংরক্ষণে সমস্যা হয়েছে — ব্রাউজার স্টোরেজ পরীক্ষা করুন।'
        );
      }
      setPendingCheckpoint(null);
    } catch (err: any) {
      setGenError(err?.message || 'বাল্ক প্রশ্নপত্র তৈরি করতে সমস্যা হয়েছে।');
    } finally {
      setGenerating(false);
      setGenProgressText('');
    }
  };

  // Regenerate a single row with a fresh seed
  const handleRegenerateSingle = async (itemIndex: number) => {
    const existing = draftItems[itemIndex];
    if (!existing) return;

    try {
      const verificationPolicy: VerificationPolicy = allowSampleLines
        ? 'allow_sample'
        : 'verified_only';
      const ctx = createPolicyEngineContext(mushafDataset, mutashabihatDataset, {
        verificationPolicy,
      });

      // Policy v2.2: rebuild active usage index excluding the row being regenerated
      const activeBase = activePapers ? historyRecordsFromActivePapers(activePapers) : [];
      const history = buildActiveUsageIndex([
        ...activeBase,
        ...draftItems
          .filter((_, idx) => idx !== itemIndex)
          .flatMap((d) => d.meta.historyRecords),
      ]);

      const matchedDiv = DIVISION_OPTIONS.find(
        (d) => d.marhala === existing.meta.marhala && d.paraGroup === existing.meta.paraGroup
      );
      const resolvedDivision: ExamDivision =
        matchedDiv?.value ?? decadeModeToDivision(existing.meta.decadeMode);
      const segmentsMap = buildAllDivisionSegments(lockedPlan?.eligibleRange);

      // W3: Preserve exact batchId including _bN suffix when regenerating a single paper
      const exactBatchId = existing.meta.historyRecords[0]?.batch_id || batchId;
      const newSeed = Math.floor(Math.random() * 9000000) + 1000;
      const selected = selectExamPaper(
        ctx,
        {
          decadeMode: existing.meta.decadeMode,
          division: resolvedDivision,
          segmentsMap,
          examCenterCode: existing.meta.examCenterCode,
          examCenterName: existing.meta.examCenterName,
          markaz: existing.meta.markaz,
          marhala: existing.meta.marhala,
          paraGroup: existing.meta.paraGroup,
          verificationPolicy,
          seed: newSeed,
          batchId: exactBatchId,
          maxReuse: lockedPlan?.options.maxReuse,
        },
        history
      );

      assertPaperFollowsThreeThirdsAndOrder(
        resolvedDivision,
        [
          selected.questions[0].online_page,
          selected.questions[1].online_page,
          selected.questions[2].online_page,
        ],
        segmentsMap
      );

      await prefetchSurahs(selected.questions.map((q) => q.surah_number), 2);

      const otherOpeningPrefixes = draftItems
        .filter((_, idx) => idx !== itemIndex)
        .flatMap((d) =>
          d.paper.quranQuestions.map((qq) => qq.text.split(' ... ')[0] || '').filter(Boolean)
        );
      const rebuilt = buildDraftItem(
        existing.index,
        batchId,
        {
          examCenterCode: existing.meta.examCenterCode,
          examCenterName: existing.meta.examCenterName,
          markaz: existing.meta.markaz,
          marhala: existing.meta.marhala,
          paraGroup: existing.meta.paraGroup,
          decadeMode: existing.meta.decadeMode,
          division: resolvedDivision,
        },
        selected,
        newSeed,
        otherOpeningPrefixes
      );

      setDraftItems((prev) => prev.map((it, idx) => (idx === itemIndex ? rebuilt : it)));
    } catch (err: any) {
      setGenError(err?.message || 'একক প্রশ্নপত্র পুনরায় তৈরি করতে সমস্যা হয়েছে।');
    }
  };

  // Policy v2.2: delete a draft paper & immediately reclaim its Mushaf slot, batch lock, and pair-overlaps
  const handleDeleteDraftItem = (itemIndex: number) => {
    setDraftItems((prev) => {
      const removed = prev.find((it) => it.index === itemIndex);
      if (removed) {
        removePaperFromHistory(removed.docId);
      }
      return prev.filter((it) => it.index !== itemIndex);
    });
  };

  // Random sample check filter
  const rollRandomSample = (size = randomSampleSize) => {
    if (draftItems.length === 0) return;
    const take = Math.min(size, draftItems.length);
    const pool = draftItems.map((_, idx) => idx);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    setRandomSampleIndices(pool.slice(0, take).sort((a, b) => a - b));
    setRandomSampleActive(true);
    setPreviewPage(1);
  };

  // Filtered + sampled preview list
  const visibleDraftItems = useMemo(() => {
    const base = randomSampleActive
      ? randomSampleIndices.map((idx) => draftItems[idx]).filter(Boolean)
      : draftItems;

    const q = previewSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (item) =>
        item.paper.madrasaName.toLowerCase().includes(q) ||
        item.paper.madrasa.toLowerCase().includes(q) ||
        item.paper.markaz.toLowerCase().includes(q)
    );
  }, [draftItems, randomSampleActive, randomSampleIndices, previewSearch]);

  const totalPreviewPages = Math.max(
    1,
    Math.ceil(visibleDraftItems.length / PREVIEW_PAGE_SIZE)
  );
  const pagedDraftItems = useMemo(() => {
    const safePage = Math.min(previewPage, totalPreviewPages);
    const start = (safePage - 1) * PREVIEW_PAGE_SIZE;
    return visibleDraftItems.slice(start, start + PREVIEW_PAGE_SIZE);
  }, [visibleDraftItems, previewPage, totalPreviewPages]);

  // Save in safe Firestore chunks with checkpoint/resume
  const handleStartChunkedSave = async () => {
    if (draftItems.length === 0 || !approvedToSave) return;

    const validation = validatePapersBeforePrint(draftItems.map((d) => d.paper));
    if (!validation.valid) {
      setGenError(validation.summaryBn);
      return;
    }

    stopSaveRef.current = false;
    setSaving(true);
    setGenError(null);

    const committedSet = new Set(committedDocIds);
    const saveItems = draftItems.map((d) => ({ docId: d.docId, paper: d.paper }));

    try {
      const finalProgress = await saveQuestionPapersBatchChunked(ownerId, saveItems, {
        chunkSize,
        alreadyCommittedDocIds: committedSet,
        shouldStop: () => stopSaveRef.current,
        onProgress: (p) => {
          setSaveProgress(p);
          setCommittedDocIds(new Set(p.committedDocIds));
        },
        onChunkCommitted: async (_chunkIds, p) => {
          const cpRes = await saveBulkCheckpoint({
            batchId,
            ownerId,
            createdAtIso: new Date().toISOString(),
            updatedAtIso: new Date().toISOString(),
            approved: true,
            decadeMode: primaryDecadeMode,
            examTitle: examTitle.trim(),
            items: draftItems,
            committedDocIds: p.committedDocIds,
            failedChunks: p.errors,
          });
          if (!cpRes.saved || cpRes.error) {
            setApiWarning(
              cpRes.error || 'চেকপয়েন্ট সংরক্ষণে সমস্যা হয়েছে — ব্রাউজার স্টোরেজ পরীক্ষা করুন।'
            );
          }
        },
      });

      setSaveProgress(finalProgress);
      setCommittedDocIds(new Set(finalProgress.committedDocIds));

      if (
        finalProgress.committedCount === draftItems.length &&
        finalProgress.errors.length === 0
      ) {
        // Record in Question History so future batches avoid repeating
        const existingHist = loadQuestionHistory();
        const newHist = draftItems.flatMap((d) => d.meta.historyRecords);
        saveQuestionHistory([...existingHist, ...newHist]);
        await clearBulkCheckpoint();
        setPendingCheckpoint(null);
        onBatchSaved(finalProgress.committedCount);
      }
    } catch (err: any) {
      setGenError(err?.message || 'বাল্ক সংরক্ষণের সময় ত্রুটি ঘটেছে।');
    } finally {
      setSaving(false);
    }
  };

  const handleResumeCheckpoint = () => {
    if (!pendingCheckpoint) return;
    setBatchId(pendingCheckpoint.batchId);
    setExamTitle(pendingCheckpoint.examTitle);
    setDraftItems(pendingCheckpoint.items);
    setCommittedDocIds(new Set(pendingCheckpoint.committedDocIds));
    setApprovedToSave(true);
    setPreviewPage(1);
    setSaveProgress({
      total: pendingCheckpoint.items.length,
      committedCount: pendingCheckpoint.committedDocIds.length,
      failedCount: 0,
      currentChunk: 0,
      totalChunks: Math.ceil(
        (pendingCheckpoint.items.length - pendingCheckpoint.committedDocIds.length) / chunkSize
      ),
      committedDocIds: pendingCheckpoint.committedDocIds,
      errors: pendingCheckpoint.failedChunks || [],
    });
    setPendingCheckpoint(null);
  };

  const handleJsonUpload = async (
    kind: 'mushaf' | 'mutashabihat',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDataImportMsg(null);
    const text = await file.text();
    if (kind === 'mushaf') {
      const res = importMushafJson(text);
      if (res.valid && res.dataset) {
        setMushafDataset(res.dataset);
        setAllowSampleLines(!res.dataset.verified);
        setDataImportMsg({
          type: 'ok',
          text: `১৫-লাইন মুসহাফ JSON লোড হয়েছে (${toBanglaDigits(res.dataset.pages.length)} পৃষ্ঠা)।`,
        });
      } else {
        setDataImportMsg({
          type: 'err',
          text: `মুসহাফ JSON ত্রুটি: ${res.errors.slice(0, 3).join(' | ')}`,
        });
      }
    } else {
      const res = importMutashabihatJson(text);
      if (res.valid && res.dataset) {
        setMutashabihatDataset(res.dataset);
        setDataImportMsg({
          type: 'ok',
          text: `মুতাশাবিহাত JSON লোড হয়েছে (${toBanglaDigits(res.dataset.entries.length)} এন্ট্রি)।`,
        });
      } else {
        setDataImportMsg({
          type: 'err',
          text: `মুতাশাবিহাত JSON ত্রুটি: ${res.errors.slice(0, 3).join(' | ')}`,
        });
      }
    }
  };

  // AI QA: Inspect up to 15 suspicious/edge-case trimmed questions using Token-Index Selection
  const handleRunTrimQa = async () => {
    if (draftItems.length === 0 || qaLoading) return;
    setQaError(null);
    setQaLoading(true);
    try {
      const DANGLING_CHECK = new Set([
        'في', 'من', 'على', 'إلى', 'الى', 'عن', 'إلا', 'الا', 'حتى', 'ثم', 'لا', 'ما', 'إن', 'أن',
      ]);
      const stripMarks = (w: string) =>
        w.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200A\u2060]/g, '').replace(/[أإآٱ]/g, 'ا').trim();

      const candidates: Array<{ input: TrimQaInputItem; itemIndex: number; qIdx: number }> = [];
      for (const item of draftItems) {
        if (candidates.length >= 15) break;
        item.paper.quranQuestions.forEach((q, qIdx) => {
          if (candidates.length >= 15) return;
          if (!q.text || !q.text.includes('...')) return;
          const rec = item.meta.historyRecords[qIdx];
          if (!rec) return;
          const fullText = getCachedAyahRangeText(rec.surah_number, rec.from_ayah, rec.to_ayah);
          if (!fullText) return;
          const tokens = fullText.split(' ').filter(Boolean);
          if (tokens.length < 10) return;

          const [opPart, clPart] = q.text.split(/\s*\.\.\.\s*/);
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
            qIdx > 0; // include Q2/Q3 edge checks

          if (!isSuspicious) return;
          const startEndIndex = Math.min(tokens.length - 4, Math.max(2, opWords.length - 1));
          const endStartIndex = Math.max(startEndIndex + 3, tokens.length - clWords.length);
          const rangeKey = `${item.docId}_q${qIdx}`;
          candidates.push({
            itemIndex: item.index,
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
    setDraftItems((prev) =>
      prev.map((it) =>
        it.index === meta.itemIndex
          ? {
              ...it,
              paper: {
                ...it.paper,
                quranQuestions: it.paper.quranQuestions.map((q, idx) =>
                  idx === meta.qIdx ? { ...q, text: sliced } : q
                ),
              },
            }
          : it
      )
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
    if (draftItems.length === 0 || auditLoading) return;
    setAuditLoading(true);
    try {
      const regionTotals = { start: 0, middle: 0, end: 0 };
      const seenRanges = new Set<string>();
      const rangeFreq = new Map<string, number>();
      let duplicateCount = 0;
      let balancedPapers = 0;

      for (const item of draftItems) {
        const diffParts = item.meta.difficultyProfile.split(' → ');
        if (diffParts.length >= 3 && diffParts[1] !== diffParts[2]) {
          balancedPapers++;
        }
        item.meta.historyRecords.forEach((rec) => {
          regionTotals[rec.start_region] = (regionTotals[rec.start_region] || 0) + 1;
          const sig = `${rec.surah_number}:${rec.from_ayah}-${rec.to_ayah}`;
          if (seenRanges.has(sig)) duplicateCount++;
          seenRanges.add(sig);
          rangeFreq.set(sig, (rangeFreq.get(sig) || 0) + 1);
        });
      }

      const totalQuestions = Math.max(1, regionTotals.start + regionTotals.middle + regionTotals.end);
      const topReusedRangesCount = Array.from(rangeFreq.values()).filter((c) => c >= 2).length;
      const flaggedTrimCount = Object.values(qaResults).filter((r) => r.status === 'flagged').length;
      const metrics: MarkazAuditMetrics = {
        totalSets: draftItems.length,
        decadeMode: primaryDecadeMode,
        policyViolations: 0,
        intraMarkazDuplicates: duplicateCount,
        regionPercentages: {
          start: Math.round((regionTotals.start / totalQuestions) * 100),
          middle: Math.round((regionTotals.middle / totalQuestions) * 100),
          end: Math.round((regionTotals.end / totalQuestions) * 100),
        },
        difficultyBalanceRatio: Number((balancedPapers / Math.max(1, draftItems.length)).toFixed(2)),
        topReusedRangesCount,
        flaggedTrimCount,
      };
      const report = await generateMarkazAuditReport(metrics);
      setAuditReport(report);
    } finally {
      setAuditLoading(false);
    }
  };

  const openInlineEdit = (itemIdx: number) => {
    const item = draftItems[itemIdx];
    if (!item) return;
    setEditingItemIndex(itemIdx);
    setPreviewQuestionIdx(0);
    setShowMushafPane(true);
    setBulkEditPrevTexts({});
    setEditDraftPaper({
      ...item.paper,
      quranQuestions: item.paper.quranQuestions.map((q) => ({ ...q })),
    });
  };

  const saveInlineEdit = () => {
    if (editingItemIndex === null || !editDraftPaper) return;
    const existing = draftItems[editingItemIndex];
    if (!existing) return;

    // W3: Re-validate Policy v2.2 rules and print validity after manual inline edit
    const matchedDiv = DIVISION_OPTIONS.find(
      (d) => d.marhala === existing.meta.marhala && d.paraGroup === existing.meta.paraGroup
    );
    const resolvedDivision: ExamDivision =
      matchedDiv?.value ?? decadeModeToDivision(existing.meta.decadeMode);
    const segmentsMap = buildAllDivisionSegments(lockedPlan?.eligibleRange);

    const parsedQs = editDraftPaper.quranQuestions.map((q, qIdx) => {
      const parsed = parseQuestionRef(q.surah, q.ayat, q.page);
      const printPage = parsed.printPage ?? Number(q.page) ?? 0;
      const onlinePage = q.onlinePage ?? (printPage > 1 ? printPage - 1 : printPage);
      const startLine = q.startLine ?? existing.meta.historyRecords[qIdx]?.start_line ?? 1;
      const fromAyah = parsed.fromAyah ?? existing.meta.historyRecords[qIdx]?.from_ayah ?? 0;
      return { q, onlinePage, printPage, startLine, fromAyah };
    });

    if (parsedQs.length === 3) {
      const hasSurahStart = parsedQs.some((p) => p.fromAyah === 1);
      if (
        !hasSurahStart &&
        !isValidQ1PageStart(parsedQs[0].startLine, 1, { allowStartRegionFallback: true })
      ) {
        setGenError(
          `Policy v2.2 ত্রুটি: সেট #${toBanglaDigits(editingItemIndex + 1)}-এর ১ নং প্রশ্ন পৃষ্ঠার শুরু থেকে (লাইন ১–৫) হতে হবে (তবে কোনো প্রশ্নে সূরার শুরু/আয়াত ১ থাকলে এই শর্ত প্রযোজ্য নয়)।`
        );
        return;
      }
      try {
        assertPaperFollowsThreeThirdsAndOrder(
          resolvedDivision,
          [parsedQs[0].onlinePage, parsedQs[1].onlinePage, parsedQs[2].onlinePage],
          segmentsMap
        );
      } catch (err: any) {
        setGenError(
          `Policy v2.2 ত্রুটি (সেট #${toBanglaDigits(editingItemIndex + 1)}): ${err?.message || 'ধারাবাহিকতা বা ব্লক লঙ্ঘন'}`
        );
        return;
      }
    }

    const printCheck = validatePapersBeforePrint([editDraftPaper]);
    if (!printCheck.valid) {
      setGenError(printCheck.summaryBn);
      return;
    }

    const updatedPaper: PaperInput = {
      ...editDraftPaper,
      quranQuestions: parsedQs.map(({ q, onlinePage, startLine }, qIdx) => ({
        ...q,
        onlinePage,
        startLine,
        batchId: q.batchId || existing.meta.historyRecords[qIdx]?.batch_id || batchId,
        mutashabihatIds:
          q.mutashabihatIds ?? existing.meta.historyRecords[qIdx]?.mutashabihat_ids ?? [],
      })),
    };

    setGenError(null);
    setApprovedToSave(false);
    const nextItems = draftItems.map((it, idx) =>
      idx === editingItemIndex ? { ...it, paper: updatedPaper } : it
    );
    setDraftItems(nextItems);
    // W8: Save checkpoint keyed by batchId after draft edit
    if (batchId) {
      void saveBulkCheckpoint({
        batchId,
        ownerId,
        createdAtIso: new Date().toISOString(),
        updatedAtIso: new Date().toISOString(),
        approved: false,
        decadeMode: primaryDecadeMode,
        examTitle: examTitle.trim(),
        items: nextItems,
        committedDocIds: Array.from(committedDocIds),
        failedChunks: saveProgress?.errors || [],
      }).then((cpRes) => {
        if (!cpRes.saved || cpRes.error) {
          setApiWarning(cpRes.error || 'চেকপয়েন্ট সংরক্ষণে সমস্যা হয়েছে।');
        }
      });
    }
    setEditingItemIndex(null);
    setEditDraftPaper(null);
    setBulkEditPrevTexts({});
  };

  // W6: Retry ONLY failed surahs and update ONLY affected placeholder questions (preserves manual edits)
  const handleRetryFailedSurahsBulk = async () => {
    if (failedSurahsList.length === 0 || retryingSurahs) return;
    setRetryingSurahs(true);
    try {
      const res = await prefetchSurahs(failedSurahsList, 2);
      const stillFailed = new Set(res.failedSurahs);
      setFailedSurahsList(res.failedSurahs);

      setDraftItems((prevItems) =>
        prevItems.map((item) => {
          let changed = false;
          const nextQs = item.paper.quranQuestions.map((q, qIdx) => {
            const rec = item.meta.historyRecords[qIdx];
            if (!rec) return q;
            const isPlaceholder = !q.text || q.text.includes('আরবি টেক্সট লোড হয়নি');
            if (!isPlaceholder || stillFailed.has(rec.surah_number)) return q;
            const rawArabic = getCachedAyahRangeText(
              rec.surah_number,
              rec.from_ayah,
              rec.to_ayah
            );
            if (!rawArabic) return q;
            const forbiddenPhrases =
              qIdx === 0
                ? []
                : Array.from(
                    new Set(
                      (item.meta.historyRecords[qIdx]?.mutashabihat_ids || [])
                        .map((id) => mutashabihatDataset.entries.find((e) => e.id === id))
                        .flatMap((m) =>
                          m
                            ? [
                                ...(m.snippet_ar ? [m.snippet_ar] : []),
                                ...(m.references || []).map((r) => r.snippet_ar || '').filter(Boolean),
                              ]
                            : []
                        )
                    )
                  );
            const trimmed = smartTrimForExamPaper(rawArabic, {
              forbiddenMutashabihatPhrases: forbiddenPhrases,
              maxCollisionStartWords: 10,
              surahNumber: rec.surah_number,
              fromAyah: rec.from_ayah,
            });
            changed = true;
            return { ...q, text: trimmed.text };
          });
          return changed ? { ...item, paper: { ...item.paper, quranQuestions: nextQs } } : item;
        })
      );

      if (res.failedSurahs.length === 0) {
        setApiWarning(null);
      } else {
        setApiWarning(
          `এখনো ${toBanglaDigits(res.failedSurahs.length)} টি সূরা লোড হয়নি (সূরা: ${res.failedSurahs.map((s) => toBanglaDigits(s)).join(', ')})।`
        );
      }
    } finally {
      setRetryingSurahs(false);
    }
  };

  const percentDone = saveProgress
    ? Math.round((saveProgress.committedCount / Math.max(1, saveProgress.total)) * 100)
    : 0;

  return (
    <div className="max-w-7xl space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-full mb-2">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Policy v1.0 · ১০০% রুল-ভিত্তিক (Zero AI) · ১৫-লাইন ইন্দোপাক</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            মারকাযভিত্তিক প্রশ্নপত্র জেনারেটর
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            প্রতি মারকাযে ৫০–৬০টি (সর্বোচ্চ ১০০টি) ইউনিক প্রশ্নপত্র, Two-Tier Anti-Repetition ও স্বয়ংক্রিয় রুল-ভিত্তিক অডিট।
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowDataImport((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 px-3.5 py-2 rounded-lg transition-colors self-start sm:self-auto whitespace-nowrap"
        >
          <Database className="w-4 h-4 text-teal-700" />
          <span>ডেটাসেট ও JSON ইমপোর্ট</span>
        </button>
      </div>

      {/* Mode Switcher */}
      <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200 text-xs font-semibold">
        <button
          type="button"
          onClick={() => setGeneratorMode('markaz')}
          className={`px-3.5 py-2 rounded-lg transition-colors ${
            generatorMode === 'markaz'
              ? 'bg-white text-teal-800 shadow-sm border border-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          মারকাযভিত্তিক জেনারেটর (ডিফল্ট)
        </button>
        <button
          type="button"
          onClick={() => setGeneratorMode('advanced')}
          className={`px-3.5 py-2 rounded-lg transition-colors ${
            generatorMode === 'advanced'
              ? 'bg-white text-teal-800 shadow-sm border border-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          অ্যাডভান্সড প্রি-ফ্লাইট মোড
        </button>
      </div>

      {/* Resume Interrupted Checkpoint Banner */}
      {pendingCheckpoint && (
        <div className="bg-sky-50 border border-sky-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <UploadCloud className="w-5 h-5 text-sky-700 flex-shrink-0 mt-0.5" />
            <div className="text-sm text-sky-950">
              <p className="font-semibold">
                একটি অসমাপ্ত ব্যাচ সেভ চেকপয়েন্ট পাওয়া গেছে (
                {toBanglaDigits(pendingCheckpoint.committedDocIds.length)} /{' '}
                {toBanglaDigits(pendingCheckpoint.items.length)} সংরক্ষিত)।
              </p>
              <p className="text-xs text-sky-800 mt-0.5">
                যেখান থেকে বন্ধ হয়েছিল সেখান থেকেই ডুপ্লিকেট ছাড়া পুনরায় সেভ চালু করা যাবে।
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-end sm:self-center">
            <button
              type="button"
              onClick={handleResumeCheckpoint}
              className="inline-flex items-center gap-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white px-3.5 py-2 rounded-lg whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>রিজিউম করুন</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await clearBulkCheckpoint();
                setPendingCheckpoint(null);
              }}
              className="text-xs font-medium text-sky-800 hover:text-sky-950 px-2.5 py-2"
            >
              বাদ দিন
            </button>
          </div>
        </div>
      )}

      {/* Collapsible Dataset & JSON Import Card */}
      {showDataImport && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
              <p className="font-semibold text-slate-800">৬১০-পৃষ্ঠা যাচাইকৃত ইনডেক্স</p>
              <p className="text-slate-600 tabular-nums">
                {toBanglaDigits(verifiedPageCount)} টি যাচাইকৃত পৃষ্ঠা (মুদ্রিত ২–৬১১) লোড আছে
              </p>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <p className="font-semibold text-slate-800">১৫-লাইন মুসহাফ লাইন JSON</p>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    mushafDataset.verified
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-800'
                  }`}
                >
                  {mushafDataset.verified ? 'Verified' : 'Sample'}
                </span>
              </div>
              <p className="text-slate-600 tabular-nums">
                {toBanglaDigits(mushafDataset.pages.length)} পৃষ্ঠা সক্রিয়
              </p>
              <div className="flex items-center gap-2 pt-1">
                <label className="inline-flex items-center gap-1 cursor-pointer font-semibold text-teal-700 hover:text-teal-900">
                  <FileUp className="w-3.5 h-3.5" />
                  <span>JSON ইমপোর্ট</span>
                  <input
                    type="file"
                    accept=".json"
                    onChange={(e) => handleJsonUpload('mushaf', e)}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    void resetMushafDatasetToDefault().then((reset) => {
                      setMushafDataset(reset);
                      setAllowSampleLines(!reset.verified);
                    });
                  }}
                  className="text-slate-500 hover:text-slate-800"
                >
                  রিসেট
                </button>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <p className="font-semibold text-slate-800">মুতাশাবিহাত ডেটাবেস</p>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    mutashabihatDataset.verified
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-800'
                  }`}
                >
                  {mutashabihatDataset.verified ? 'Verified CC0' : 'Sample'}
                </span>
              </div>
              <p className="text-slate-600 tabular-nums">
                {toBanglaDigits(mutashabihatDataset.entries.length)} টি সম-দশক এন্ট্রি সক্রিয়
              </p>
              <div className="flex items-center gap-2 pt-1">
                <label className="inline-flex items-center gap-1 cursor-pointer font-semibold text-teal-700 hover:text-teal-900">
                  <FileUp className="w-3.5 h-3.5" />
                  <span>JSON ইমপোর্ট</span>
                  <input
                    type="file"
                    accept=".json"
                    onChange={(e) => handleJsonUpload('mutashabihat', e)}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    void resetMutashabihatDatasetToDefault().then(setMutashabihatDataset);
                  }}
                  className="text-slate-500 hover:text-slate-800"
                >
                  রিসেট
                </button>
              </div>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={allowSampleLines}
              onChange={(e) => setAllowSampleLines(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>
              সম্পূর্ণ ৬১০-পৃষ্ঠা লাইন-লেভেল JSON ইমপোর্ট না থাকা অবস্থায় নমুনা লাইন ডেটাসেট ব্যবহারের অনুমতি দিন (টেস্টিং মোড)
            </span>
          </label>

          {dataImportMsg && (
            <div
              className={`p-3 rounded-lg text-xs ${
                dataImportMsg.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-red-50 text-red-700 border border-red-200'
              }`}
            >
              {dataImportMsg.text}
            </div>
          )}
        </section>
      )}

      {generatorMode === 'markaz' ? (
        <MarkazGeneratorPanel
          ownerId={ownerId}
          activePapers={activePapers || []}
          activePapersLoaded={activePapersLoaded}
          activePapersError={activePapersError}
          onRefreshActivePapers={onRefreshActivePapers}
          customQuestions={customQuestions}
          mushafDataset={mushafDataset}
          mutashabihatDataset={mutashabihatDataset}
          allowSampleLines={allowSampleLines}
          examTitle={examTitle}
          onExamTitleChange={setExamTitle}
          onBatchSaved={onBatchSaved}
        />
      ) : (
        <>
      {/* Mandatory Pre-Flight Gate (mounted at top before Generate Questions button) */}
      <PreFlightGate
        counts={counts}
        options={preFlightOptions}
        lockedPlan={lockedPlan}
        onChangeCounts={setCounts}
        onChangeOptions={setPreFlightOptions}
        onLockPlan={(locked) => {
          setGenError(null);
          setLockedPlan(locked);
        }}
        onUnlockPlan={() => setLockedPlan(null)}
      />

      {/* Configuration Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Policy & Bank Rules */}
        <section className="lg:col-span-12 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Layers className="w-4 h-4 text-teal-700" />
            <span>১. পরীক্ষা ও প্রশ্ন নির্বাচন সেটিংস</span>
          </h2>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              পরীক্ষার শিরোনাম (A5 Landscape হেডারে দেখাবে)
            </label>
            <input
              type="text"
              value={examTitle}
              onChange={(e) => setExamTitle(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {/* Tajweed & Dua/Masala Auto-Assignment */}
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoAssignBank}
                  onChange={(e) => setAutoAssignBank(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>তাজবীদ ও দোয়া/মাসআলা অটো যুক্ত করুন</span>
              </label>
              <button
                type="button"
                onClick={onOpenQuestionBank}
                className="text-xs font-semibold text-teal-700 hover:text-teal-900"
              >
                ব্যাংক দেখুন
              </button>
            </div>

            {autoAssignBank && (
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    তাজবীদ সংখ্যা
                  </label>
                  <select
                    value={tajweedPerPaper}
                    onChange={(e) => setTajweedPerPaper(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    {[0, 1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {toBanglaDigits(n)} টি
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    দোয়া/মাসআলা
                  </label>
                  <select
                    value={duaMasalaPerPaper}
                    onChange={(e) => setDuaMasalaPerPaper(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    {[0, 1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {toBanglaDigits(n)} টি
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    বণ্টন নিয়ম
                  </label>
                  <select
                    value={bankAssignMode}
                    onChange={(e) => setBankAssignMode(e.target.value as BankAssignMode)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="rotate">ঘুরিয়ে বণ্টন</option>
                    <option value="random">র‍্যান্ডম</option>
                    <option value="fixed">নির্ধারিত একই</option>
                  </select>
                </div>
              </div>
            )}
          </div>

        </section>

        {/* Full-width: Markaz × Marhala/Para-Group Quota Matrix */}
        <section className="lg:col-span-12 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                ২. মারকায ও মারহালা/পারা গ্রুপ অনুযায়ী প্রশ্নপত্রের সংখ্যা নির্ধারণ (
                <span className="text-teal-700 tabular-nums">
                  {toBanglaDigits(selectedCentersList.length)} / {toBanglaDigits(allAvailableCenters.length)} মারকায · মোট {toBanglaDigits(totalAssignedQuota)} টি প্রশ্নপত্র
                </span>
                )
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                প্রতিটি মারকাযের ঘরে সংখ্যা বসালেই উপরের Pre-Flight Gate-এর মোট হিসাব স্বয়ংক্রিয়ভাবে আপডেট হবে। সব ঘর ০ রাখলে Pre-Flight Gate-এর সংখ্যা নির্বাচিত মারকাযগুলোতে সমানভাবে বণ্টন হবে।
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setShowCustomCenterBox((v) => !v)}
                className="text-sky-700 hover:text-sky-900 px-2.5 py-1 rounded-md bg-sky-50 border border-sky-200"
              >
                {showCustomCenterBox ? 'তালিকায় ফিরুন' : 'CSV / ৩,০০০ মারকায পেস্ট'}
              </button>
              {totalAssignedQuota > 0 && (
                <button
                  type="button"
                  onClick={handleClearAllQuotas}
                  className="text-rose-700 hover:text-rose-900 px-2.5 py-1 rounded-md bg-rose-50 border border-rose-200"
                >
                  কোটা শূন্য করুন
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const next = new Set(allAvailableCenters.map((c) => c.code));
                  setSelectedCenterCodes(next);
                  if (Object.keys(markazQuotas).length > 0) syncPreFlightFromQuotas(markazQuotas, next);
                }}
                className="text-teal-700 hover:text-teal-900"
              >
                সব নির্বাচন
              </button>
              <span className="text-slate-300">|</span>
              <button
                type="button"
                onClick={() => {
                  const next = new Set<string>();
                  setSelectedCenterCodes(next);
                  if (Object.keys(markazQuotas).length > 0) syncPreFlightFromQuotas(markazQuotas, next);
                }}
                className="text-slate-500 hover:text-slate-800"
              >
                সব বাতিল
              </button>
            </div>
          </div>

          {!quotasMatchPlanCounts && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <span>
                সতর্কতা: নিচের মারকায কোটার যোগফল ({toBanglaDigits(totalAssignedQuota)}) ও উপরের Pre-Flight সংখ্যা ({toBanglaDigits(totalPapersFromCounts)}) মিলছে না।
              </span>
              <button
                type="button"
                onClick={() => syncPreFlightFromQuotas(markazQuotas, selectedCenterCodes)}
                className="px-3 py-1 rounded-md bg-amber-700 hover:bg-amber-800 text-white font-semibold"
              >
                কোটা থেকে সিঙ্ক করুন
              </button>
            </div>
          )}

          {showCustomCenterBox ? (
            <div className="space-y-2 flex-1">
              <p className="text-xs text-slate-500">
                প্রতি লাইনে{' '}
                <code className="bg-slate-100 px-1 rounded">
                  কোড,মারকাযের নাম,জোন,১-১০,১১-২০,২১-৩০,১-২০,১১-৩০,১-১০ ও ২১-৩০,১-৩০
                </code>{' '}
                ফরম্যাটে (অথবা শুধু প্রথম ৩ কলাম) সর্বোচ্চ ৩,০০০ মারকায পেস্ট করুন:
              </p>
              <textarea
                value={customCenterText}
                onChange={(e) => setCustomCenterText(e.target.value)}
                placeholder={
                  '1001,দারুল উলুম দত্তপাড়া মাদরাসা,নরসিংদী সদর,5,4,3,2,2,1,6\n1002,জামিয়া কুরআনিয়া মে’রাজুল উলুম,নরসিংদী সদর,3,3,2,1,1,0,4'
                }
                className="w-full h-56 p-3 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 font-mono"
              />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="relative sm:col-span-2">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={centerSearch}
                    onChange={(e) => {
                      setCenterSearch(e.target.value);
                      setQuotaPage(1);
                    }}
                    placeholder="কোড বা মারকায খুঁজুন..."
                    className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <select
                  value={centerMarkazFilter}
                  onChange={(e) => {
                    setCenterMarkazFilter(e.target.value);
                    setQuotaPage(1);
                  }}
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  <option value="">সকল জোন ({toBanglaDigits(markazFilterOptions.length)})</option>
                  {markazFilterOptions.map((mk) => (
                    <option key={mk} value={mk}>
                      {mk}
                    </option>
                  ))}
                </select>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                    <tr>
                      <th rowSpan={2} className="px-3 py-2 w-8 text-center border-r border-slate-200">
                        ✓
                      </th>
                      <th rowSpan={2} className="px-3 py-2 min-w-[230px] border-r border-slate-200">
                        মারকায (কোড ও জোন)
                      </th>
                      <th colSpan={3} className="px-2 py-1.5 text-center font-semibold text-teal-800 border-r border-b border-slate-200">
                        দশ পারা
                      </th>
                      <th colSpan={3} className="px-2 py-1.5 text-center font-semibold text-sky-800 border-r border-b border-slate-200">
                        বিশ পারা
                      </th>
                      <th className="px-2 py-1.5 text-center font-semibold text-amber-800 border-r border-b border-slate-200">
                        ত্রিশ পারা
                      </th>
                      <th rowSpan={2} className="px-3 py-2 text-center font-bold whitespace-nowrap">
                        মোট
                      </th>
                    </tr>
                    <tr className="bg-slate-50/70 text-[11px] text-slate-600">
                      {DIVISION_KEYS.map((dk) => (
                        <th
                          key={dk}
                          className="px-1.5 py-1 text-center font-medium border-r border-slate-200 whitespace-nowrap"
                        >
                          {DIVISION_SHORT_LABEL[dk]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagedQuotaCenters.map((center) => {
                      const checked = selectedCenterCodes.has(center.code);
                      const row = markazQuotas[center.code] || ZERO_EXAM_COUNTS;
                      const rowTotal = sumRowCounts(row);
                      return (
                        <tr
                          key={center.code}
                          className={
                            checked ? 'bg-teal-50/20 hover:bg-teal-50/40' : 'opacity-65 hover:bg-slate-50'
                          }
                        >
                          <td className="px-3 py-2 text-center border-r border-slate-100">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const next = new Set(selectedCenterCodes);
                                if (next.has(center.code)) next.delete(center.code);
                                else next.add(center.code);
                                setSelectedCenterCodes(next);
                                if (Object.keys(markazQuotas).length > 0) {
                                  syncPreFlightFromQuotas(markazQuotas, next);
                                }
                              }}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                            />
                          </td>
                          <td className="px-3 py-2 border-r border-slate-100">
                            <p className="font-medium text-slate-800 leading-snug">
                              <span className="text-slate-500 tabular-nums mr-1">
                                [{center.code}]
                              </span>
                              {center.name}
                            </p>
                            <p className="text-[11px] text-slate-500">{center.markaz}</p>
                          </td>
                          {DIVISION_KEYS.map((dk) => (
                            <td key={dk} className="px-1 py-1.5 text-center border-r border-slate-100">
                              <input
                                type="number"
                                min={0}
                                value={row[dk] === 0 ? '' : row[dk]}
                                placeholder="0"
                                onChange={(e) => handleQuotaCellChange(center.code, dk, e.target.value)}
                                className="w-12 px-1 py-1 text-center text-xs border border-slate-300 rounded bg-white tabular-nums focus:outline-none focus:ring-1 focus:ring-teal-600"
                              />
                            </td>
                          ))}
                          <td className="px-3 py-2 text-center font-bold text-slate-900 tabular-nums">
                            {toBanglaDigits(rowTotal)}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredCenters.length === 0 && (
                      <tr>
                        <td colSpan={10} className="text-center text-xs text-slate-500 py-6">
                          কোনো মারকায পাওয়া যায়নি।
                        </td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot className="bg-slate-100/90 border-t border-slate-200 font-bold text-slate-800 tabular-nums">
                    <tr>
                      <td colSpan={2} className="px-3 py-2 text-right border-r border-slate-200">
                        মোট (নির্বাচিত মারকায):
                      </td>
                      {DIVISION_KEYS.map((dk) => (
                        <td key={dk} className="px-1 py-2 text-center border-r border-slate-200">
                          {toBanglaDigits(aggregatedQuotaCounts[dk])}
                        </td>
                      ))}
                      <td className="px-3 py-2 text-center text-teal-800">
                        {toBanglaDigits(totalAssignedQuota)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {totalQuotaPages > 1 && (
                <div className="flex items-center justify-end gap-2 text-xs text-slate-600 tabular-nums">
                  <span>
                    পৃষ্ঠা {toBanglaDigits(Math.min(quotaPage, totalQuotaPages))} /{' '}
                    {toBanglaDigits(totalQuotaPages)}
                  </span>
                  <button
                    type="button"
                    disabled={quotaPage <= 1}
                    onClick={() => setQuotaPage((p) => Math.max(1, p - 1))}
                    className="p-1 rounded border border-slate-200 disabled:opacity-40 hover:bg-slate-50"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={quotaPage >= totalQuotaPages}
                    onClick={() => setQuotaPage((p) => Math.min(totalQuotaPages, p + 1))}
                    className="p-1 rounded border border-slate-200 disabled:opacity-40 hover:bg-slate-50"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </>
          )}

          {/* Generate Preview CTA */}
          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100">
            <div className="text-xs text-slate-600 tabular-nums">
              তৈরি হবে:{' '}
              <strong className="text-slate-900">
                {toBanglaDigits(lockedPlan?.totalPapers ?? totalPapersFromCounts)}
              </strong>{' '}
              টি প্রশ্নপত্র
              {totalAssignedQuota > 0 && (
                <span className="ml-2 text-teal-800 font-medium">
                  (মারকায কোটা অনুযায়ী)
                </span>
              )}
              {!mushafDataset.verified && (
                <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200">
                  নমুনা ১৫-লাইন মোড
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={handleGenerateBatch}
              disabled={
                generating ||
                saving ||
                selectedCentersList.length === 0 ||
                lockedPlan === null ||
                !quotasMatchPlanCounts
              }
              title={
                lockedPlan === null
                  ? 'প্রথমে উপরের Pre-Flight Gate থেকে প্ল্যান কনফার্ম ও লক করুন'
                  : !quotasMatchPlanCounts
                    ? 'মারকায কোটা ও Pre-Flight সংখ্যা সিঙ্ক করুন'
                    : undefined
              }
              className="inline-flex items-center gap-2 bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white text-sm font-semibold px-5 py-2.5 rounded-lg transition-colors whitespace-nowrap"
            >
              {generating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>
                {generating ? 'প্রিভিউ তৈরি হচ্ছে...' : 'প্রিভিউ তৈরি করুন (Generate)'}
              </span>
            </button>
          </div>

          {generating && genProgressText && (
            <p className="text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2">
              {genProgressText}
            </p>
          )}
        </section>
      </div>

      {genError && (
        <div className="p-3.5 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <span>{genError}</span>
          </div>
          <button type="button" onClick={() => setGenError(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {apiWarning && (
        <div className="p-3.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl text-xs flex flex-wrap items-center justify-between gap-3">
          <span>{apiWarning}</span>
          <div className="flex items-center gap-2">
            {failedSurahsList.length > 0 && (
              <button
                type="button"
                disabled={retryingSurahs}
                onClick={handleRetryFailedSurahsBulk}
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
            <button type="button" onClick={() => setApiWarning(null)}>
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Preview & Approval Gate */}
      {draftItems.length > 0 && (
        <section className="space-y-4">
          {/* QA Toolbar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex flex-wrap items-center gap-2">
                  <span>
                    ৩. প্রিভিউ ও অনুমোদন গেট ({toBanglaDigits(draftItems.length)} টি প্রশ্নপত্র)
                  </span>
                  {generatedPlanSignature && (
                    <span className="text-[11px] font-mono font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                      Lock: {generatedPlanSignature}
                    </span>
                  )}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  ক্লাউডে সংরক্ষণের আগে র‍্যান্ডম স্যাম্পল যাচাই করুন এবং প্রয়োজনে একক প্রশ্নপত্র পুনরায় জেনারেট বা সম্পাদনা করুন।
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleRunTrimQa}
                  disabled={qaLoading || draftItems.length === 0}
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
                  disabled={auditLoading || draftItems.length === 0}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-40 transition-colors whitespace-nowrap"
                >
                  {auditLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  )}
                  <span>{auditLoading ? 'রিপোর্ট তৈরি...' : 'মারকায অডিট রিপোর্ট (AI)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBatchPdfOpen(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100 transition-colors"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>ব্যাচ PDF / টেস্ট (৫টি)</span>
                </button>
                <select
                  value={randomSampleSize}
                  onChange={(e) => setRandomSampleSize(Number(e.target.value))}
                  className="text-xs border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
                >
                  <option value={20}>২০টি</option>
                  <option value={25}>২৫টি</option>
                  <option value={50}>৫০টি</option>
                </select>
                <button
                  type="button"
                  onClick={() => rollRandomSample(randomSampleSize)}
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors ${
                    randomSampleActive
                      ? 'bg-sky-700 text-white border-sky-700'
                      : 'bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100'
                  }`}
                >
                  <Shuffle className="w-3.5 h-3.5" />
                  <span>র‍্যান্ডম স্যাম্পল চেক</span>
                </button>
                {randomSampleActive && (
                  <button
                    type="button"
                    onClick={() => {
                      setRandomSampleActive(false);
                      setPreviewPage(1);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 px-2.5 py-1.5 rounded-lg bg-slate-100"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>সব দেখুন</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="relative w-full sm:max-w-xs">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={previewSearch}
                  onChange={(e) => {
                    setPreviewSearch(e.target.value);
                    setPreviewPage(1);
                  }}
                  placeholder="প্রিভিউতে মারকায বা জোন খুঁজুন..."
                  className="w-full pl-9 pr-3 py-1.5 text-xs sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div className="flex items-center gap-2 text-xs text-slate-600 tabular-nums">
                <span>
                  দেখানো হচ্ছে {toBanglaDigits(pagedDraftItems.length)} /{' '}
                  {toBanglaDigits(visibleDraftItems.length)} টি
                </span>
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                    disabled={previewPage <= 1}
                    className="p-1.5 rounded-md border border-slate-200 disabled:opacity-40 hover:bg-slate-50"
                    aria-label="পূর্ববর্তী পৃষ্ঠা"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="px-2 font-semibold">
                    {toBanglaDigits(Math.min(previewPage, totalPreviewPages))} /{' '}
                    {toBanglaDigits(totalPreviewPages)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPreviewPage((p) => Math.min(totalPreviewPages, p + 1))}
                    disabled={previewPage >= totalPreviewPages}
                    className="p-1.5 rounded-md border border-slate-200 disabled:opacity-40 hover:bg-slate-50"
                    aria-label="পরবর্তী পৃষ্ঠা"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>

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

          {/* Paginated Preview Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-semibold">
                <tr>
                  <th className="px-4 py-3 whitespace-nowrap"># / কেন্দ্র</th>
                  <th className="px-4 py-3 min-w-[230px]">১ম প্রশ্ন (সহজ)</th>
                  <th className="px-4 py-3 min-w-[230px]">২য় প্রশ্ন (মুতাশাবিহাত)</th>
                  <th className="px-4 py-3 min-w-[230px]">৩য় প্রশ্ন (ভারসাম্য)</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">কার্যক্রম</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedDraftItems.map((item) => {
                  const isCommitted = committedDocIds.has(item.docId);
                  const [q1, q2, q3] = item.paper.quranQuestions;
                  const metaParts = [
                    {
                      q: q1,
                      summary: item.meta.q1Summary,
                      page: item.meta.q1PrintPage,
                      lines: item.meta.q1Lines,
                      diff: 'easy' as DifficultyLevel,
                      hasMut: false,
                    },
                    {
                      q: q2,
                      summary: item.meta.q2Summary,
                      page: item.meta.q2PrintPage,
                      lines: item.meta.q2Lines,
                      diff: (item.meta.difficultyProfile.split(' → ')[1] as DifficultyLevel) || 'medium',
                      hasMut: true,
                    },
                    {
                      q: q3,
                      summary: item.meta.q3Summary,
                      page: item.meta.q3PrintPage,
                      lines: item.meta.q3Lines,
                      diff: (item.meta.difficultyProfile.split(' → ')[2] as DifficultyLevel) || 'hard',
                      hasMut: true,
                    },
                  ];

                  return (
                    <tr
                      key={item.docId}
                      className={`align-top ${
                        isCommitted ? 'bg-emerald-50/30' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <td className="px-4 py-3 space-y-1 max-w-[220px]">
                        <div className="flex items-center gap-1.5 tabular-nums">
                          <span className="font-bold text-slate-900">
                            #{toBanglaDigits(item.index + 1)}
                          </span>
                          <span className="text-slate-500">[{item.paper.madrasa}]</span>
                          {isCommitted && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded-full">
                              <CheckCircle2 className="w-3 h-3" />
                              সেভড
                            </span>
                          )}
                        </div>
                        <p className="font-semibold text-slate-900 leading-snug">
                          {item.paper.madrasaName}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {item.paper.markaz} · {item.paper.paraGroup}
                        </p>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          তাজবীদ: {toBanglaDigits(item.paper.tajweedSnapshot.length)} · দোয়া/মাসআলা:{' '}
                          {toBanglaDigits(item.paper.duaMasalaSnapshot.length)}
                        </p>
                      </td>

                      {metaParts.map((part, pIdx) => {
                        const badge = DIFFICULTY_BADGE[part.diff] || DIFFICULTY_BADGE.medium;
                        const histRec = item.meta.historyRecords[pIdx];
                        const regionKey = histRec?.start_region || 'start';
                        const printPageNum = Number(part.page ?? part.q?.page ?? 0);
                        const onlinePageNum = part.q?.onlinePage ?? histRec?.start_page;
                        const paraInfo =
                          (Number.isInteger(printPageNum) && printPageNum > 0
                            ? getHafeziParaPage(printPageNum)
                            : null) ??
                          (onlinePageNum ? getHafeziParaPageFromOnline(onlinePageNum) : null);
                        const startLine = part.q?.startLine ?? histRec?.start_line;
                        return (
                          <td key={pIdx} className="px-4 py-3 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                              <span className="font-semibold text-slate-800">{part.summary}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1 text-[10px] tabular-nums">
                              {paraInfo && (
                                <span className="bg-teal-50 text-teal-800 border border-teal-200 px-1.5 py-0.5 rounded font-semibold">
                                  পারা {toBanglaDigits(paraInfo.para)} · পৃষ্ঠা {toBanglaDigits(paraInfo.pageInPara)}
                                </span>
                              )}
                              <span className="bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                                মোট {toBanglaDigits(part.page ?? part.q?.page ?? '')}
                              </span>
                              <span className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">
                                {startLine !== undefined
                                  ? `লাইন ${toBanglaDigits(startLine)} থেকে · ${toBanglaDigits(part.lines)} লাইন`
                                  : `${toBanglaDigits(part.lines)} লাইন`}
                              </span>
                              <span className="bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                                {REGION_LABEL[regionKey]}
                              </span>
                              <span className={`px-1.5 py-0.5 rounded border ${badge.cls}`}>
                                {badge.label}
                              </span>
                              {part.hasMut && (
                                <span className="bg-teal-50 text-teal-800 border border-teal-200 px-1.5 py-0.5 rounded">
                                  মুতাশাবিহাত
                                </span>
                              )}
                            </div>
                            <p
                              dir="rtl"
                              className="font-arabic text-base leading-[1.9] text-slate-900 bg-slate-50/70 p-2 rounded-lg border border-slate-100"
                              style={{ letterSpacing: 0 }}
                            >
                              {part.q?.text}
                            </p>
                            {(() => {
                              const rKey = `${item.docId}_q${pIdx}`;
                              const qaRes = qaResults[rKey];
                              if (!qaRes) return null;
                              const hasSuggestion =
                                qaRes.suggestedStartEndIndex !== null &&
                                qaRes.suggestedEndStartIndex !== null;
                              return (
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
                                    {qaRes.reasonBn && (
                                      <span className="text-slate-600">{qaRes.reasonBn}</span>
                                    )}
                                  </div>
                                  {qaRes.status === 'flagged' && hasSuggestion && (
                                    <button
                                      type="button"
                                      onClick={() => handleApplyQaCut(rKey)}
                                      className="font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 px-2 py-0.5 rounded-md whitespace-nowrap"
                                    >
                                      প্রস্তাবিত কাট প্রয়োগ করুন
                                    </button>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                        );
                      })}

                      <td className="px-4 py-3 text-right whitespace-nowrap space-y-1.5">
                        <button
                          type="button"
                          onClick={() => handleRegenerateSingle(item.index)}
                          disabled={saving || isCommitted}
                          className="w-full inline-flex items-center justify-center gap-1 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 disabled:opacity-40 border border-teal-200 px-2.5 py-1.5 rounded-lg transition-colors"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>পুনরায়</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openInlineEdit(item.index)}
                          disabled={saving || isCommitted}
                          className="w-full inline-flex items-center justify-center gap-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-40 border border-slate-300 px-2.5 py-1.5 rounded-lg transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>সম্পাদনা</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteDraftItem(item.index)}
                          disabled={saving || isCommitted}
                          className="w-full inline-flex items-center justify-center gap-1 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 disabled:opacity-40 border border-red-200 px-2.5 py-1.5 rounded-lg transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>মুছুন</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Approval & Safe Chunked Save Footer */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <label className="inline-flex items-start gap-2.5 cursor-pointer text-sm text-slate-800">
                <input
                  type="checkbox"
                  checked={approvedToSave}
                  onChange={(e) => setApprovedToSave(e.target.checked)}
                  disabled={saving}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>
                  <strong className="font-semibold">অনুমোদন:</strong> আমি প্রিভিউ ও স্যাম্পল যাচাই করেছি এবং{' '}
                  <span className="tabular-nums font-semibold">
                    {toBanglaDigits(draftItems.length)}
                  </span>{' '}
                  টি প্রশ্নপত্র ক্লাউডে সংরক্ষণ করার অনুমতি দিচ্ছি।
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  value={chunkSize}
                  onChange={(e) => setChunkSize(Number(e.target.value))}
                  disabled={saving}
                  className="text-xs sm:text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white"
                >
                  <option value={50}>৫০টি করে চাঙ্ক</option>
                  <option value={100}>১০০টি করে চাঙ্ক</option>
                </select>

                {saving ? (
                  <button
                    type="button"
                    onClick={() => {
                      stopSaveRef.current = true;
                    }}
                    className="inline-flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold px-4 py-2 rounded-lg"
                  >
                    <PauseCircle className="w-4 h-4" />
                    <span>বিরতি দিন (Pause)</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStartChunkedSave}
                    disabled={!approvedToSave || committedDocIds.size >= draftItems.length}
                    className="inline-flex items-center gap-2 bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white text-sm font-semibold px-6 py-2.5 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <UploadCloud className="w-4 h-4" />
                    <span>
                      {committedDocIds.size > 0 && committedDocIds.size < draftItems.length
                        ? `বাকি ${toBanglaDigits(draftItems.length - committedDocIds.size)}টি রিজিউম সেভ`
                        : committedDocIds.size >= draftItems.length
                        ? 'সবগুলো সংরক্ষিত হয়েছে'
                        : 'ক্লাউডে বাল্ক সংরক্ষণ শুরু করুন'}
                    </span>
                  </button>
                )}

                {!saving && (
                  <button
                    type="button"
                    onClick={async () => {
                      setDraftItems([]);
                      setSaveProgress(null);
                      setCommittedDocIds(new Set());
                      await clearBulkCheckpoint();
                    }}
                    className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg"
                    title="ড্রাফট মুছুন"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {saveProgress && (
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between text-xs font-semibold tabular-nums">
                  <span className="text-slate-700">
                    সংরক্ষিত: {toBanglaDigits(saveProgress.committedCount)} /{' '}
                    {toBanglaDigits(saveProgress.total)} ({toBanglaDigits(percentDone)}%)
                  </span>
                  <div className="flex items-center gap-3">
                    {saveProgress.failedCount > 0 && (
                      <span className="text-red-600">
                        ব্যর্থ: {toBanglaDigits(saveProgress.failedCount)}
                      </span>
                    )}
                    <span className="text-slate-500">
                      ব্যাচ: {toBanglaDigits(saveProgress.currentChunk)} /{' '}
                      {toBanglaDigits(saveProgress.totalChunks)}
                    </span>
                  </div>
                </div>

                <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-teal-600 transition-all duration-300"
                    style={{ width: `${percentDone}%` }}
                  />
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
          </div>
        </section>
      )}
        </>
      )}

      {/* Single Paper Inline Edit Modal with Live 15-Line Mushaf Page Preview */}
      {editingItemIndex !== null && editDraftPaper && (() => {
        const activeQ =
          editDraftPaper.quranQuestions[previewQuestionIdx] || editDraftPaper.quranQuestions[0];
        const parsedActive = parseQuestionRef(activeQ?.surah, activeQ?.ayat, activeQ?.page);
        const activePageNum = parsedActive.printPage || 3;
        const activeSelection: AyahSelectionRange | null =
          parsedActive.surah && parsedActive.fromAyah && parsedActive.toAyah
            ? {
                start: { surah: parsedActive.surah, ayah: parsedActive.fromAyah },
                end: { surah: parsedActive.surah, ayah: parsedActive.toAyah },
              }
            : null;

        const handleApplyMushafSelection = (payload: MushafApplyPayload) => {
          const targetIdx = previewQuestionIdx;
          const prevText = editDraftPaper.quranQuestions[targetIdx]?.text || '';
          if (prevText.trim() && prevText !== payload.text) {
            setBulkEditPrevTexts((prev) => ({ ...prev, [targetIdx]: prevText }));
          }
          setEditDraftPaper((curr) =>
            curr
              ? {
                  ...curr,
                  quranQuestions: curr.quranQuestions.map((item, i) =>
                    i === targetIdx
                      ? {
                          ...item,
                          surah: payload.surah,
                          ayat: payload.ayat,
                          page: payload.page,
                          text: payload.text,
                        }
                      : item
                  ),
                }
              : null
          );
        };

        return (
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px] flex justify-center items-center p-3 sm:p-4 z-50 no-print">
            <div
              className={`bg-white border border-slate-200 rounded-xl w-full ${
                showMushafPane ? 'max-w-6xl' : 'max-w-3xl'
              } max-h-[92vh] flex flex-col overflow-hidden transition-all`}
            >
              <header className="px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-slate-900">
                    একক প্রশ্নপত্র সম্পাদনা — #{toBanglaDigits(editingItemIndex + 1)}
                  </h3>
                  <p className="text-xs text-slate-500 truncate">{editDraftPaper.madrasaName}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowMushafPane((v) => !v)}
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors ${
                      showMushafPane
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>{showMushafPane ? 'পেইজ লুকান' : 'কুরআন পেইজ দেখুন'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingItemIndex(null);
                      setEditDraftPaper(null);
                      setBulkEditPrevTexts({});
                    }}
                    className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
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
                  {editDraftPaper.quranQuestions.map((q, qIdx) => {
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
                              const origHist =
                                editingItemIndex !== null
                                  ? draftItems[editingItemIndex]?.meta.historyRecords[qIdx]
                                  : undefined;
                              const hdrPrintPage =
                                parsedHdr.printPage ??
                                (q.onlinePage ? q.onlinePage + 1 : undefined) ??
                                origHist?.start_print_page;
                              const hdrPara = hdrPrintPage
                                ? getHafeziParaPage(hdrPrintPage)
                                : origHist?.start_page
                                  ? getHafeziParaPageFromOnline(origHist.start_page)
                                  : null;
                              const hdrStartLine = q.startLine ?? origHist?.start_line;
                              const hdrLineCount = origHist?.line_count;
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
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPreviewQuestionIdx(qIdx);
                                setShowMushafPane(true);
                              }}
                              className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-md border ${
                                isActive
                                  ? 'bg-teal-700 text-white border-teal-700'
                                  : 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                              }`}
                            >
                              <BookOpen className="w-3 h-3" />
                              <span>পেইজ {toBanglaDigits(q.page || '?')}</span>
                            </button>
                            {bulkEditPrevTexts[qIdx] !== undefined && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const prevText = bulkEditPrevTexts[qIdx];
                                  if (prevText === undefined) return;
                                  setEditDraftPaper((curr) =>
                                    curr
                                      ? {
                                          ...curr,
                                          quranQuestions: curr.quranQuestions.map((item, i) =>
                                            i === qIdx ? { ...item, text: prevText } : item
                                          ),
                                        }
                                      : null
                                  );
                                  setBulkEditPrevTexts((prev) => {
                                    const next = { ...prev };
                                    delete next[qIdx];
                                    return next;
                                  });
                                }}
                                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap"
                              >
                                <Undo2 className="w-3.5 h-3.5" />
                                <span>আগের অবস্থায় ফিরুন</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const trimmed = smartTrimArabicAyahs(q.text);
                                const normalized = q.text.trim().replace(/\s+/g, ' ');
                                if (trimmed !== normalized && q.text.trim()) {
                                  setBulkEditPrevTexts((prev) => ({ ...prev, [qIdx]: q.text }));
                                }
                                setEditDraftPaper((curr) =>
                                  curr
                                    ? {
                                        ...curr,
                                        quranQuestions: curr.quranQuestions.map((item, i) =>
                                          i === qIdx ? { ...item, text: trimmed } : item
                                        ),
                                      }
                                    : null
                                );
                              }}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900 whitespace-nowrap"
                            >
                              <Scissors className="w-3.5 h-3.5" />
                              <span>সংক্ষিপ্ত করুন</span>
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2.5">
                          <input
                            type="text"
                            value={q.surah}
                            onFocus={() => setPreviewQuestionIdx(qIdx)}
                            onChange={(e) => {
                              const val = e.target.value;
                              setEditDraftPaper((curr) =>
                                curr
                                  ? {
                                      ...curr,
                                      quranQuestions: curr.quranQuestions.map((item, i) =>
                                        i === qIdx ? { ...item, surah: val } : item
                                      ),
                                    }
                                  : null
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
                              setEditDraftPaper((curr) =>
                                curr
                                  ? {
                                      ...curr,
                                      quranQuestions: curr.quranQuestions.map((item, i) =>
                                        i === qIdx ? { ...item, ayat: val } : item
                                      ),
                                    }
                                  : null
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
                              setEditDraftPaper((curr) =>
                                curr
                                  ? {
                                      ...curr,
                                      quranQuestions: curr.quranQuestions.map((item, i) =>
                                        i === qIdx ? { ...item, page: val } : item
                                      ),
                                    }
                                  : null
                              );
                            }}
                            placeholder="পৃষ্ঠা"
                            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                          />
                        </div>

                        <textarea
                          dir="rtl"
                          value={q.text}
                          onFocus={() => setPreviewQuestionIdx(qIdx)}
                          onChange={(e) => {
                            const val = e.target.value;
                            setBulkEditPrevTexts((prev) => {
                              if (!(qIdx in prev)) return prev;
                              const next = { ...prev };
                              delete next[qIdx];
                              return next;
                            });
                            setEditDraftPaper((curr) =>
                              curr
                                ? {
                                    ...curr,
                                    quranQuestions: curr.quranQuestions.map((item, i) =>
                                      i === qIdx ? { ...item, text: val } : item
                                    ),
                                  }
                                : null
                            );
                          }}
                          className="w-full h-24 p-3 border border-slate-300 rounded-lg font-arabic text-xl leading-[2] bg-white"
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
                      canvasMaxHeightClass="max-h-[42vh]"
                      applyButtonLabel={`${toBanglaDigits(previewQuestionIdx + 1)} নং প্রশ্নে প্রয়োগ করুন`}
                      onApplySelection={handleApplyMushafSelection}
                    />
                  </div>
                )}
              </main>

              <footer className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2 bg-slate-50">
                <button
                  type="button"
                  onClick={() => {
                    setEditingItemIndex(null);
                    setEditDraftPaper(null);
                    setBulkEditPrevTexts({});
                  }}
                  className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  onClick={saveInlineEdit}
                  className="px-5 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg"
                >
                  প্রিভিউতে আপডেট করুন
                </button>
              </footer>
            </div>
          </div>
        );
      })()}

      {isBatchPdfOpen && draftItems.length > 0 && (
        <Suspense fallback={null}>
          <BatchPdfModal
            papers={draftItems.map((d) => d.paper)}
            onClose={() => setBatchPdfOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
};

export default BulkGenerator;
