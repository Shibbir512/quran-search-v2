import React, { useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  FileDown,
  FileUp,
  Layers,
  Loader2,
  PauseCircle,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { markazData, type Madrasa } from '../utils/madrasaData';
import { tajweedQuestions, duaMasalaQuestions } from '../utils/questionData';
import { getSurahByNumber, toBanglaDigits } from '../utils/surahData';
import { smartTrimArabicAyahs } from '../utils/arabicTrim';
import {
  getCachedAyahRangeText,
  prefetchSurahs,
} from '../utils/quranApiService';
import {
  getActiveMushafDataset,
  getActiveMutashabihatDataset,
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
  buildHistoryIndex,
  loadQuestionHistory,
  saveQuestionHistory,
} from '../utils/historyService';
import {
  createPolicyEngineContext,
  selectExamPaper,
  type BatchCenterTarget,
  type SelectedExamPaper,
} from '../utils/questionSelectionEngine';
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
  VerificationPolicy,
} from '../types';
const BatchPdfModal = lazy(() => import('./BatchPdfModal'));

interface BulkGeneratorProps {
  ownerId: string;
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

const DECADE_OPTIONS: Array<{
  value: DecadeMode;
  label: string;
  marhala: string;
  paraGroup: string;
}> = [
  { value: '1-10', label: '১ম দশক (পারা ১–১০)', marhala: 'দশ পারা', paraGroup: '১-১০' },
  { value: '11-20', label: '২য় দশক (পারা ১১–২০)', marhala: 'দশ পারা', paraGroup: '১১-২০' },
  { value: '21-30', label: '৩য় দশক (পারা ২১–৩০)', marhala: 'দশ পারা', paraGroup: '২১-৩০' },
  {
    value: 'all_three',
    label: 'তিন দশক একত্রে (১-১০, ১১-২০, ২১-৩০)',
    marhala: 'ত্রিশ পারা',
    paraGroup: '১-৩০',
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

const PREVIEW_PAGE_SIZE = 25;

const BulkGenerator: React.FC<BulkGeneratorProps> = ({
  ownerId,
  customQuestions,
  onBatchSaved,
  onOpenQuestionBank,
}) => {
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

  // Configuration controls
  const [examTitle, setExamTitle] = useState('বার্ষিক কেন্দ্রীয় পরীক্ষা — ১৪৪৭ হিজরী');
  const [decadeMode, setDecadeMode] = useState<DecadeMode>('all_three');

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

  const importedCenters: FlatCenter[] = useMemo(() => {
    if (!customCenterText.trim()) return [];
    const lines = customCenterText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const parsed: FlatCenter[] = [];
    lines.forEach((line, idx) => {
      const parts = line.split(',').map((p) => p.trim());
      if (parts.length >= 2) {
        parsed.push({
          code: parts[0] || `C${idx + 1}`,
          name: parts[1],
          markaz: parts[2] || 'কাস্টম মারকায',
        });
      } else {
        parsed.push({
          code: `C${idx + 1}`,
          name: parts[0],
          markaz: 'কাস্টম মারকায',
        });
      }
    });
    return parsed.slice(0, 3000);
  }, [customCenterText]);

  const allAvailableCenters = useMemo(
    () => (importedCenters.length > 0 ? importedCenters : builtInCenters),
    [importedCenters, builtInCenters]
  );

  const [centerSearch, setCenterSearch] = useState('');
  const [centerMarkazFilter, setCenterMarkazFilter] = useState('');
  const [selectedCenterCodes, setSelectedCenterCodes] = useState<Set<string>>(
    () => new Set(builtInCenters.map((c) => c.code))
  );

  // Sync selection when switching between built-in and imported center list
  useEffect(() => {
    setSelectedCenterCodes(new Set(allAvailableCenters.map((c) => c.code)));
  }, [allAvailableCenters]);

  const [targetPaperCount, setTargetPaperCount] = useState<number>(86);
  const [useTargetScale, setUseTargetScale] = useState<boolean>(false);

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

  // Preview table controls
  const [previewSearch, setPreviewSearch] = useState('');
  const [previewPage, setPreviewPage] = useState(1);
  const [randomSampleActive, setRandomSampleActive] = useState(false);
  const [randomSampleSize, setRandomSampleSize] = useState<number>(25);
  const [randomSampleIndices, setRandomSampleIndices] = useState<number[]>([]);

  // Single paper inline edit modal
  const [editingItemIndex, setEditingItemIndex] = useState<number | null>(null);
  const [editDraftPaper, setEditDraftPaper] = useState<PaperInput | null>(null);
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

  const effectivePaperCount = useMemo(() => {
    if (selectedCentersList.length === 0) return 0;
    if (!useTargetScale) return Math.min(3000, selectedCentersList.length);
    return Math.min(3000, Math.max(1, targetPaperCount));
  }, [selectedCentersList.length, useTargetScale, targetPaperCount]);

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

    const tPicked = pickSlice(mergedTajweedPool, tajweedPerPaper, 17);
    const dmPicked = pickSlice(mergedDuaMasalaPool, duaMasalaPerPaper, 53);

    return {
      tajweedQuestionIds: tPicked.map((i) => i.id),
      tajweedSnapshot: tPicked.map((i) => ({ id: i.id, text: i.text })),
      duaMasalaQuestionIds: dmPicked.map((i) => i.id),
      duaMasalaSnapshot: dmPicked.map((i) => ({
        id: i.id,
        type: i.type,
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
    seedUsed: number
  ): BulkDraftItem => {
    const quranQuestions: QuranQuestion[] = selected.questions.map((q, qIdx) => {
      const rawArabic = getCachedAyahRangeText(q.surah_number, q.from_ayah, q.to_ayah);
      const trimmedArabic = rawArabic ? smartTrimArabicAyahs(rawArabic) : '';
      return {
        id: qIdx + 1,
        surah: String(q.surah_number),
        ayat: q.ayat_range_label,
        page: String(q.print_page ?? q.online_page),
        text:
          trimmedArabic ||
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
    const mutNote =
      q2.mutashabihat[0]?.note_bn || q3.mutashabihat[0]?.note_bn || undefined;

    return {
      index,
      docId: makeDeterministicPaperId(newBatchId, index, target.examCenterCode),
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
        historyRecords: selected.history_records,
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

    if (selectedCentersList.length === 0) {
      setGenError('অন্তত একটি পরীক্ষাকেন্দ্র (মাদরাসা) নির্বাচন করুন।');
      return;
    }

    const decadeCfg = DECADE_OPTIONS.find((d) => d.value === decadeMode) || DECADE_OPTIONS[3];
    const verificationPolicy: VerificationPolicy = allowSampleLines
      ? 'allow_sample'
      : 'verified_only';

    setGenerating(true);
    setGenProgressText('Policy v1.0 ক্যান্ডিডেট ইনডেক্স প্রস্তুত হচ্ছে...');

    try {
      const ctx = createPolicyEngineContext(mushafDataset, mutashabihatDataset, {
        verificationPolicy,
      });

      const newBatchId = `bulk_${Date.now()}`;
      const existingHistory = loadQuestionHistory();
      const historyIndex = buildHistoryIndex([...existingHistory]);
      const baseSeed = Math.floor(Date.now() % 1000000);

      // Build target centers up to effectivePaperCount (1..3,000)
      const targets: BatchCenterTarget[] = [];
      for (let i = 0; i < effectivePaperCount; i++) {
        const src = selectedCentersList[i % selectedCentersList.length];
        const round = Math.floor(i / selectedCentersList.length) + 1;
        const multiSetSuffix =
          effectivePaperCount > selectedCentersList.length ? ` (সেট ${toBanglaDigits(round)})` : '';
        targets.push({
          examCenterCode:
            effectivePaperCount > selectedCentersList.length
              ? `${src.code}_S${round}`
              : src.code,
          examCenterName: `${src.name}${multiSetSuffix}`,
          markaz: src.markaz,
          marhala: decadeCfg.marhala,
          paraGroup: decadeCfg.paraGroup,
          decadeMode,
        });
      }

      const rawSelections: Array<{
        index: number;
        target: BatchCenterTarget;
        selected: SelectedExamPaper;
        seedUsed: number;
      }> = [];
      const usedSurahs = new Set<number>();

      // Generate in slices of 200 to keep UI thread smooth
      const SLICE = 200;
      for (let start = 0; start < targets.length; start += SLICE) {
        const end = Math.min(start + SLICE, targets.length);
        for (let i = start; i < end; i++) {
          const target = targets[i];
          const seedUsed = baseSeed + i;
          const selected = selectExamPaper(
            ctx,
            {
              decadeMode: target.decadeMode,
              examCenterCode: target.examCenterCode,
              examCenterName: target.examCenterName,
              markaz: target.markaz,
              marhala: target.marhala,
              paraGroup: target.paraGroup,
              verificationPolicy,
              seed: seedUsed,
              batchId: newBatchId,
            },
            historyIndex
          );
          appendToHistoryIndex(historyIndex, selected.history_records);
          selected.questions.forEach((q) => usedSurahs.add(q.surah_number));
          rawSelections.push({ index: i, target, selected, seedUsed });
        }
        setGenProgressText(
          `প্রশ্নপত্র নির্বাচন চলছে: ${toBanglaDigits(end)} / ${toBanglaDigits(targets.length)}...`
        );
        await new Promise((r) => setTimeout(r, 0));
      }

      // Fetch unique surahs once from api.alquran.cloud
      const uniqueSurahList = Array.from(usedSurahs);
      setGenProgressText(
        `ইন্দোপাক আরবি আয়াত লোড হচ্ছে (${toBanglaDigits(uniqueSurahList.length)} টি সূরা)...`
      );
      const { failedSurahs } = await prefetchSurahs(uniqueSurahList, 6, (loaded, total) => {
        if (total > 0) {
          setGenProgressText(
            `আরবি সূরা লোড হচ্ছে: ${toBanglaDigits(loaded)} / ${toBanglaDigits(total)}...`
          );
        }
      });

      if (failedSurahs.length > 0) {
        setApiWarning(
          `ইন্টারনেট বা API সমস্যার কারণে ${toBanglaDigits(failedSurahs.length)} টি সূরার আরবি টেক্সট লোড করা যায়নি। চাইলে প্রিভিউতে ম্যানুয়ালি যুক্ত করতে পারবেন।`
        );
      }

      setGenProgressText('স্মার্ট অটো-ট্রিম ও প্রিভিউ তৈরি হচ্ছে...');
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
              item.seedUsed
            )
          );
        }
        await new Promise((r) => setTimeout(r, 0));
      }

      setBatchId(newBatchId);
      setDraftItems(builtItems);
      setPreviewPage(1);

      // Persist initial draft checkpoint
      await saveBulkCheckpoint({
        batchId: newBatchId,
        ownerId,
        createdAtIso: new Date().toISOString(),
        updatedAtIso: new Date().toISOString(),
        approved: false,
        decadeMode,
        examTitle: examTitle.trim(),
        items: builtItems,
        committedDocIds: [],
        failedChunks: [],
      });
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

      const history = buildHistoryIndex(
        draftItems
          .filter((_, idx) => idx !== itemIndex)
          .flatMap((d) => d.meta.historyRecords)
      );

      const newSeed = Math.floor(Math.random() * 9000000) + 1000;
      const selected = selectExamPaper(
        ctx,
        {
          decadeMode: existing.meta.decadeMode,
          examCenterCode: existing.meta.examCenterCode,
          examCenterName: existing.meta.examCenterName,
          markaz: existing.meta.markaz,
          marhala: existing.meta.marhala,
          paraGroup: existing.meta.paraGroup,
          verificationPolicy,
          seed: newSeed,
          batchId,
        },
        history
      );

      await prefetchSurahs(selected.questions.map((q) => q.surah_number));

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
        },
        selected,
        newSeed
      );

      setDraftItems((prev) => prev.map((it, idx) => (idx === itemIndex ? rebuilt : it)));
    } catch (err: any) {
      setGenError(err?.message || 'একক প্রশ্নপত্র পুনরায় তৈরি করতে সমস্যা হয়েছে।');
    }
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
          await saveBulkCheckpoint({
            batchId,
            ownerId,
            createdAtIso: new Date().toISOString(),
            updatedAtIso: new Date().toISOString(),
            approved: true,
            decadeMode,
            examTitle: examTitle.trim(),
            items: draftItems,
            committedDocIds: p.committedDocIds,
            failedChunks: p.errors,
          });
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
    setDecadeMode(pendingCheckpoint.decadeMode);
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

  const openInlineEdit = (itemIdx: number) => {
    const item = draftItems[itemIdx];
    if (!item) return;
    setEditingItemIndex(itemIdx);
    setEditDraftPaper({
      ...item.paper,
      quranQuestions: item.paper.quranQuestions.map((q) => ({ ...q })),
    });
  };

  const saveInlineEdit = () => {
    if (editingItemIndex === null || !editDraftPaper) return;
    setDraftItems((prev) =>
      prev.map((it, idx) => (idx === editingItemIndex ? { ...it, paper: editDraftPaper } : it))
    );
    setEditingItemIndex(null);
    setEditDraftPaper(null);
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
            <span>Policy v1.0 · ১৫-লাইন ইন্দোপাক অটো-জেনারেটর</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            বাল্ক প্রশ্নপত্র জেনারেটর (সর্বোচ্চ ৩,০০০টি)
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            দশক নিয়ম, মাঝখানে মুতাশাবিহাত, ১০–১২ লাইন ও পজিশন ডাইভার্সিটি মেনে স্বয়ংক্রিয়ভাবে প্রশ্নপত্র তৈরি ও যাচাই করুন।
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

      {/* Configuration Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Policy & Bank Rules */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Layers className="w-4 h-4 text-teal-700" />
            <span>১. পরীক্ষা ও প্রশ্ন নির্বাচন সেটিংস</span>
          </h2>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              পরীক্ষার শিরোনাম (A4 হেডারে দেখাবে)
            </label>
            <input
              type="text"
              value={examTitle}
              onChange={(e) => setExamTitle(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              দশক সিলেকশন (Policy v1.0)
            </label>
            <select
              value={decadeMode}
              onChange={(e) => setDecadeMode(e.target.value as DecadeMode)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              {DECADE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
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

          {/* Batch Scaling up to 3,000 */}
          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={useTargetScale}
                onChange={(e) => setUseTargetScale(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <span>কাস্টম মোট প্রশ্নপত্র সংখ্যা নির্ধারণ করুন (সর্বোচ্চ ৩,০০০)</span>
            </label>

            {useTargetScale && (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={3000}
                    value={targetPaperCount}
                    onChange={(e) =>
                      setTargetPaperCount(
                        Math.min(3000, Math.max(1, Number(e.target.value) || 1))
                      )
                    }
                    className="w-28 px-3 py-1.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {[50, 100, 500, 1000, 3000].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setTargetPaperCount(preset)}
                        className={`text-xs px-2.5 py-1 rounded-md border tabular-nums ${
                          targetPaperCount === preset
                            ? 'bg-teal-700 text-white border-teal-700'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {toBanglaDigits(preset)}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  নির্বাচিত কেন্দ্রগুলোর মধ্য থেকে ক্রমান্বয়ে {toBanglaDigits(effectivePaperCount)} টি ইউনিক প্রশ্নপত্র তৈরি হবে।
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Right: Exam Center Selector */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900">
              ২. পরীক্ষাকেন্দ্র / মাদরাসা নির্বাচন (
              <span className="text-teal-700 tabular-nums">
                {toBanglaDigits(selectedCentersList.length)} / {toBanglaDigits(allAvailableCenters.length)}
              </span>
              )
            </h2>

            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setShowCustomCenterBox((v) => !v)}
                className="text-sky-700 hover:text-sky-900 px-2.5 py-1 rounded-md bg-sky-50 border border-sky-200"
              >
                {showCustomCenterBox ? 'তালিকায় ফিরুন' : 'CSV / ৩,০০০ কেন্দ্র পেস্ট'}
              </button>
              <button
                type="button"
                onClick={() =>
                  setSelectedCenterCodes(new Set(allAvailableCenters.map((c) => c.code)))
                }
                className="text-teal-700 hover:text-teal-900"
              >
                সব নির্বাচন
              </button>
              <span className="text-slate-300">|</span>
              <button
                type="button"
                onClick={() => setSelectedCenterCodes(new Set())}
                className="text-slate-500 hover:text-slate-800"
              >
                সব বাতিল
              </button>
            </div>
          </div>

          {showCustomCenterBox ? (
            <div className="space-y-2 flex-1">
              <p className="text-xs text-slate-500">
                প্রতি লাইনে <code className="bg-slate-100 px-1 rounded">কোড,মাদরাসার নাম,মারকায</code> ফরম্যাটে সর্বোচ্চ ৩,০০০ কেন্দ্র পেস্ট করুন (খালি রাখলে ডিফল্ট মাদরাসা তালিকা ব্যবহৃত হবে):
              </p>
              <textarea
                value={customCenterText}
                onChange={(e) => setCustomCenterText(e.target.value)}
                placeholder={'1001,দারুল উলুম দত্তপাড়া মাদরাসা,নরসিংদী সদর\n1002,জামিয়া কুরআনিয়া মে’রাজুল উলুম,নরসিংদী সদর'}
                className="w-full h-56 p-3 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 font-mono"
              />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={centerSearch}
                    onChange={(e) => setCenterSearch(e.target.value)}
                    placeholder="কোড বা মাদরাসা খুঁজুন..."
                    className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <select
                  value={centerMarkazFilter}
                  onChange={(e) => setCenterMarkazFilter(e.target.value)}
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  <option value="">সকল মারকায ({toBanglaDigits(markazFilterOptions.length)})</option>
                  {markazFilterOptions.map((mk) => (
                    <option key={mk} value={mk}>
                      {mk}
                    </option>
                  ))}
                </select>
              </div>

              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-60 overflow-y-auto">
                {filteredCenters.map((center) => {
                  const checked = selectedCenterCodes.has(center.code);
                  return (
                    <label
                      key={center.code}
                      className={`flex items-start gap-2.5 px-3 py-2 cursor-pointer text-xs transition-colors ${
                        checked ? 'bg-teal-50/40 hover:bg-teal-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setSelectedCenterCodes((prev) => {
                            const next = new Set(prev);
                            if (next.has(center.code)) next.delete(center.code);
                            else next.add(center.code);
                            return next;
                          });
                        }}
                        className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-slate-800 truncate">
                          <span className="text-slate-500 tabular-nums mr-1.5">
                            [{center.code}]
                          </span>
                          {center.name}
                        </p>
                        <p className="text-[11px] text-slate-500">{center.markaz}</p>
                      </div>
                    </label>
                  );
                })}
                {filteredCenters.length === 0 && (
                  <p className="text-center text-xs text-slate-500 py-6">
                    কোনো মাদরাসা পাওয়া যায়নি।
                  </p>
                )}
              </div>
            </>
          )}

          {/* Generate Preview CTA */}
          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100">
            <div className="text-xs text-slate-600 tabular-nums">
              তৈরি হবে: <strong className="text-slate-900">{toBanglaDigits(effectivePaperCount)}</strong> টি প্রশ্নপত্র
              {!mushafDataset.verified && (
                <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200">
                  নমুনা ১৫-লাইন মোড
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={handleGenerateBatch}
              disabled={generating || saving || effectivePaperCount === 0}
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
        <div className="p-3.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl text-xs flex items-center justify-between gap-3">
          <span>{apiWarning}</span>
          <button type="button" onClick={() => setApiWarning(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Preview & Approval Gate */}
      {draftItems.length > 0 && (
        <section className="space-y-4">
          {/* QA Toolbar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  ৩. প্রিভিউ ও অনুমোদন গেট ({toBanglaDigits(draftItems.length)} টি প্রশ্নপত্র)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  ক্লাউডে সংরক্ষণের আগে র‍্যান্ডম স্যাম্পল যাচাই করুন এবং প্রয়োজনে একক প্রশ্নপত্র পুনরায় জেনারেট বা সম্পাদনা করুন।
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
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
                  placeholder="প্রিভিউতে মাদরাসা বা মারকায খুঁজুন..."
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
                        const regionKey =
                          item.meta.historyRecords[pIdx]?.start_region || 'start';
                        return (
                          <td key={pIdx} className="px-4 py-3 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                              <span className="font-semibold text-slate-800">{part.summary}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1 text-[11px] tabular-nums">
                              <span className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">
                                পৃষ্ঠা {toBanglaDigits(part.page ?? part.q?.page ?? '')}
                              </span>
                              <span className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">
                                {toBanglaDigits(part.lines)} লাইন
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
                            >
                              {part.q?.text}
                            </p>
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

      {/* Single Paper Inline Edit Modal */}
      {editingItemIndex !== null && editDraftPaper && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px] flex justify-center items-center p-4 z-50 no-print">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <header className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  একক প্রশ্নপত্র সম্পাদনা — #{toBanglaDigits(editingItemIndex + 1)}
                </h3>
                <p className="text-xs text-slate-500">{editDraftPaper.madrasaName}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingItemIndex(null);
                  setEditDraftPaper(null);
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </header>

            <main className="p-5 flex-1 overflow-y-auto space-y-4">
              {editDraftPaper.quranQuestions.map((q, qIdx) => (
                <div
                  key={q.id}
                  className="p-4 border border-slate-200 rounded-xl space-y-3 bg-slate-50/40"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800">
                      {toBanglaDigits(qIdx + 1)} নং প্রশ্ন
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const trimmed = smartTrimArabicAyahs(q.text);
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
                      className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900"
                    >
                      <Scissors className="w-3.5 h-3.5" />
                      <span>সংক্ষিপ্ত করুন</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      value={q.surah}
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
                    onChange={(e) => {
                      const val = e.target.value;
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
                  />
                </div>
              ))}
            </main>

            <footer className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2 bg-slate-50">
              <button
                type="button"
                onClick={() => {
                  setEditingItemIndex(null);
                  setEditDraftPaper(null);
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
      )}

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
