import React, { useState, useEffect, useMemo, useCallback, lazy, Suspense } from 'react';
import {
  collection,
  onSnapshot,
  query,
  where,
  limit,
} from 'firebase/firestore';
import {
  Printer,
  Pencil,
  Trash2,
  Plus,
  RotateCcw,
  Loader2,
  BookOpen,
  CloudUpload,
  CheckCircle2,
  ArrowUpDown,
  AlertTriangle,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from './firebase';
import ErrorBoundary from './components/ErrorBoundary';
import { FirebaseProvider, useFirebaseAuth } from './components/FirebaseAuthContext';
import AuthGate from './components/AuthGate';
import Sidebar from './components/Sidebar';
import Header from './components/Header';
import Footer from './components/Footer';
import AddQuestion from './components/AddQuestion';
import PrintablePaperView from './components/PrintablePaperView';
import QuestionBankManager from './components/QuestionBankManager';
const BulkGenerator = lazy(() => import('./components/BulkGenerator'));
import { markazData, marhalaData, type Madrasa } from './utils/madrasaData';
import { tajweedQuestions, duaMasalaQuestions } from './utils/questionData';
import {
  QUESTION_PAPERS_COLLECTION,
  CUSTOM_QUESTIONS_COLLECTION,
  mapDocToPaper,
  mapDocToCustomQuestion,
  createQuestionPaper,
  updateQuestionPaper,
  deleteQuestionPaper,
  deleteQuestionPapersBatch,
  fetchAllActiveQuestionPapers,
  migrateLocalPapersToCloud,
  type PaperInput,
} from './utils/questionService';
import type { AppView, CustomQuestion, SavedQuestionPaper } from './types';
import { toBanglaDigits } from './utils/surahData';
import { removePaperFromHistory } from './utils/historyService';
import {
  emptyUsageStats,
  reconcileUsageStatsWithActivePapers,
  saveUsageStats,
} from './utils/questionUsageStatsStore';
import { loadActiveMutashabihatDataset } from './utils/mushafDataStore';

const LEGACY_STORAGE_KEY = 'madrasa_question_papers';

const readLegacyPapers = (): PaperInput[] => {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p: any) => p && p.marhala && p.markaz && p.madrasa)
      .map((p: any) => {
        const madrasaInfo = markazData
          .flatMap((m) => m.madrasas)
          .find((mad) => mad.code === p.madrasa);
        const tajIds: string[] = Array.isArray(p.tajweedQuestionIds) ? p.tajweedQuestionIds : [];
        const dmIds: string[] = Array.isArray(p.duaMasalaQuestionIds) ? p.duaMasalaQuestionIds : [];

        return {
          marhala: String(p.marhala || ''),
          paraGroup: String(p.paraGroup || ''),
          markaz: String(p.markaz || ''),
          madrasa: String(p.madrasa || ''),
          madrasaName: madrasaInfo?.name || String(p.madrasa || ''),
          examTitle: String(p.examTitle || ''),
          quranQuestions: Array.isArray(p.quranQuestions) ? p.quranQuestions : [],
          tajweedQuestionIds: tajIds,
          duaMasalaQuestionIds: dmIds,
          tajweedSnapshot: tajIds
            .map((id) => tajweedQuestions.find((q) => q.id === id))
            .filter(Boolean)
            .map((q) => ({ id: q!.id, text: q!.text })),
          duaMasalaSnapshot: dmIds
            .map((id) => duaMasalaQuestions.find((q) => q.id === id))
            .filter(Boolean)
            .map((q) => ({ id: q!.id, type: q!.type, text: q!.text })),
        };
      });
  } catch {
    return [];
  }
};

const DashboardApp: React.FC = () => {
  const {
    user,
    emailVerified,
    authReady,
    resendVerificationEmail,
    refreshVerificationStatus,
    authError,
    authSuccess,
    clearAuthMessages,
  } = useFirebaseAuth();
  const uid = user?.uid;
  const [verifyingEmail, setVerifyingEmail] = useState(false);
  const [resendingEmail, setResendingEmail] = useState(false);
  const [verifyBannerDismissed, setVerifyBannerDismissed] = useState(false);

  const [view, setView] = useState<AppView>('list');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const [savedQuestionPapers, setSavedQuestionPapers] = useState<SavedQuestionPaper[]>([]);
  const [papersLimit, setPapersLimit] = useState<number>(250);
  const [papersLoading, setPapersLoading] = useState(true);
  // C5: Complete paginated active dataset for fairness/usage stats & generation gating
  const [allActivePapers, setAllActivePapers] = useState<SavedQuestionPaper[]>([]);
  const [allActivePapersLoaded, setAllActivePapersLoaded] = useState(false);
  const [allActivePapersError, setAllActivePapersError] = useState<string | null>(null);
  const [customQuestions, setCustomQuestions] = useState<CustomQuestion[]>([]);
  const [bankLoading, setBankLoading] = useState(true);

  const [activePaperId, setActivePaperId] = useState<string | null>(null);
  const [paperToDelete, setPaperToDelete] = useState<string | null>(null);
  const [selectedPaperIds, setSelectedPaperIds] = useState<Set<string>>(() => new Set());
  const [bulkDeleteTarget, setBulkDeleteTarget] = useState<{
    mode: 'selected' | 'all';
    ids: string[];
    title: string;
  } | null>(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkDeleteProgress, setBulkDeleteProgress] = useState<string>('');
  const [toast, setToast] = useState<string | null>(null);

  // Legacy localStorage migration banner
  const [legacyPapers, setLegacyPapers] = useState<PaperInput[]>(() => readLegacyPapers());
  const [migrating, setMigrating] = useState(false);

  // Filter states
  const [selectedMarhala, setSelectedMarhala] = useState('');
  const [selectedParaGroup, setSelectedParaGroup] = useState('');
  const [selectedMarkaz, setSelectedMarkaz] = useState('');
  const [selectedMadrasa, setSelectedMadrasa] = useState('');
  const [availableMadrasas, setAvailableMadrasas] = useState<Madrasa[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  const [sortConfig, setSortConfig] = useState<{
    key: 'date' | 'questionCount';
    direction: 'asc' | 'desc';
  }>({
    key: 'date',
    direction: 'desc',
  });

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  };

  const refreshAllActivePapers = useCallback(async () => {
    if (!uid) {
      setAllActivePapers([]);
      setAllActivePapersLoaded(false);
      setAllActivePapersError(null);
      return;
    }
    setAllActivePapersError(null);
    try {
      const fullList = await fetchAllActiveQuestionPapers(uid, 250);
      setAllActivePapers(fullList);
      setAllActivePapersLoaded(true);
    } catch (err: any) {
      setAllActivePapersLoaded(false);
      setAllActivePapersError(
        err?.message || 'সক্রিয় প্রশ্নপত্রের সম্পূর্ণ তালিকা লোড করতে সমস্যা হয়েছে।'
      );
    }
  }, [uid]);

  useEffect(() => {
    if (!authReady || !uid) {
      setAllActivePapers([]);
      setAllActivePapersLoaded(false);
      setAllActivePapersError(null);
      return;
    }
    setAllActivePapersLoaded(false);
    void refreshAllActivePapers();
  }, [authReady, uid, refreshAllActivePapers]);

  // Live Firestore subscription for user's saved question papers (table display)
  useEffect(() => {
    if (!authReady || !uid) {
      setSavedQuestionPapers([]);
      setPapersLoading(false);
      return;
    }

    setPapersLoading(true);
    const papersQuery = query(
      collection(db, QUESTION_PAPERS_COLLECTION),
      where('ownerId', '==', uid),
      limit(papersLimit)
    );

    const unsubscribe = onSnapshot(
      papersQuery,
      (snapshot) => {
        const docs = snapshot.docs.map((d) => mapDocToPaper(d.id, d.data()));
        setSavedQuestionPapers(docs);
        setPapersLoading(false);
      },
      (error) => {
        setPapersLoading(false);
        handleFirestoreError(error, OperationType.LIST, QUESTION_PAPERS_COLLECTION);
      }
    );

    return unsubscribe;
  }, [authReady, uid, papersLimit]);

  // Live Firestore subscription for user's custom question bank
  useEffect(() => {
    if (!authReady || !uid) {
      setCustomQuestions([]);
      setBankLoading(false);
      return;
    }

    setBankLoading(true);
    const bankQuery = query(
      collection(db, CUSTOM_QUESTIONS_COLLECTION),
      where('ownerId', '==', uid),
      limit(200)
    );

    const unsubscribe = onSnapshot(
      bankQuery,
      (snapshot) => {
        const docs = snapshot.docs
          .map((d) => mapDocToCustomQuestion(d.id, d.data()))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        setCustomQuestions(docs);
        setBankLoading(false);
      },
      (error) => {
        setBankLoading(false);
        handleFirestoreError(error, OperationType.LIST, CUSTOM_QUESTIONS_COLLECTION);
      }
    );

    return unsubscribe;
  }, [authReady, uid]);

  const activePaper = useMemo(
    () => savedQuestionPapers.find((p) => p.id === activePaperId) || null,
    [savedQuestionPapers, activePaperId]
  );

  const availableParaGroups =
    marhalaData.find((m) => m.name === selectedMarhala)?.paraGroups || [];

  const handleMarhalaChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setSelectedMarhala(e.target.value);
    setSelectedParaGroup('');
  };

  const handleMarkazChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const markazName = e.target.value;
    setSelectedMarkaz(markazName);
    const markaz = markazData.find((m) => m.name === markazName);
    setAvailableMadrasas(markaz ? markaz.madrasas : []);
    setSelectedMadrasa('');
  };

  const resetFilters = () => {
    setSelectedMarhala('');
    setSelectedParaGroup('');
    setSelectedMarkaz('');
    setSelectedMadrasa('');
    setAvailableMadrasas([]);
    setSearchQuery('');
  };

  const hasActiveFilters = Boolean(
    selectedMarhala || selectedParaGroup || selectedMarkaz || selectedMadrasa || searchQuery.trim()
  );

  const handleSavePaper = async (paper: PaperInput, existingPaperId?: string) => {
    if (!uid) return;
    if (existingPaperId) {
      await updateQuestionPaper(existingPaperId, paper);
      void refreshAllActivePapers();
      showToast('প্রশ্নপত্র সফলভাবে হালনাগাদ হয়েছে।');
      setActivePaperId(existingPaperId);
      setView('print');
    } else {
      const newId = await createQuestionPaper(uid, paper);
      void refreshAllActivePapers();
      showToast('নতুন প্রশ্নপত্র ক্লাউডে সংরক্ষিত হয়েছে।');
      setActivePaperId(newId);
      setView('print');
    }
  };

  const handleDeletePaper = async (id: string) => {
    await deleteQuestionPaper(id);
    // Policy v2.2: immediately reclaim deleted paper's Mushaf slot, batch lock, and pair-overlaps
    removePaperFromHistory(id);
    const nextAllActive = allActivePapersLoaded
      ? allActivePapers.filter((p) => p.id !== id)
      : savedQuestionPapers.filter((p) => p.id !== id);
    if (allActivePapersLoaded) {
      setAllActivePapers(nextAllActive);
    } else {
      void refreshAllActivePapers();
    }
    // W1: Derive usage stats solely from remaining active papers so deletions always decrement to 0
    if (uid) {
      try {
        const mutDb = await loadActiveMutashabihatDataset().catch(() => undefined);
        const reconciled = reconcileUsageStatsWithActivePapers(
          emptyUsageStats(),
          nextAllActive,
          mutDb,
          { isFullDataset: allActivePapersLoaded }
        );
        await saveUsageStats(uid, reconciled);
      } catch {
        // Non-blocking: deletion succeeded in Firestore
      }
    }
    if (activePaperId === id) {
      setActivePaperId(null);
    }
    setSelectedPaperIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setPaperToDelete(null);
    showToast('প্রশ্নপত্রটি মুছে ফেলা হয়েছে এবং এর স্থানটি পুনরায় ব্যবহারের জন্য মুক্ত করা হয়েছে।');
  };

  // Prune any selected IDs that are no longer present in savedQuestionPapers
  useEffect(() => {
    setSelectedPaperIds((prev) => {
      if (prev.size === 0) return prev;
      const existing = new Set(savedQuestionPapers.map((p) => p.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (existing.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [savedQuestionPapers]);

  const toggleSelectPaper = (id: string) => {
    setSelectedPaperIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirmBulkDelete = async () => {
    if (!bulkDeleteTarget || bulkDeleteTarget.ids.length === 0) return;
    const targetIds = bulkDeleteTarget.ids;
    const idSet = new Set(targetIds);

    setBulkDeleting(true);
    setBulkDeleteProgress(`০ / ${toBanglaDigits(targetIds.length)} টি মুছে ফেলা হচ্ছে...`);
    try {
      const deletedCount = await deleteQuestionPapersBatch(targetIds, (done, total) => {
        setBulkDeleteProgress(`${toBanglaDigits(done)} / ${toBanglaDigits(total)} টি মুছে ফেলা হচ্ছে...`);
      });

      targetIds.forEach((id) => {
        try {
          removePaperFromHistory(id);
        } catch {
          // Non-blocking local history cleanup
        }
      });

      const nextAllActive = allActivePapersLoaded
        ? allActivePapers.filter((p) => !idSet.has(p.id))
        : savedQuestionPapers.filter((p) => !idSet.has(p.id));
      if (allActivePapersLoaded) {
        setAllActivePapers(nextAllActive);
      } else {
        void refreshAllActivePapers();
      }

      // W1: Reconcile usage stats directly from remaining active papers (sole ground truth)
      if (uid) {
        try {
          const mutDb = await loadActiveMutashabihatDataset().catch(() => undefined);
          const reconciled = reconcileUsageStatsWithActivePapers(
            emptyUsageStats(),
            nextAllActive,
            mutDb,
            { isFullDataset: allActivePapersLoaded }
          );
          await saveUsageStats(uid, reconciled);
        } catch {
          // Non-blocking: deletion succeeded in Firestore
        }
      }

      if (activePaperId && idSet.has(activePaperId)) {
        setActivePaperId(null);
      }
      setSelectedPaperIds((prev) => {
        const next = new Set(prev);
        targetIds.forEach((id) => next.delete(id));
        return next;
      });
      setBulkDeleteTarget(null);
      showToast(`${toBanglaDigits(deletedCount)} টি প্রশ্নপত্র মুছে ফেলা হয়েছে এবং স্থানগুলো পুনরায় ব্যবহারের জন্য মুক্ত হয়েছে।`);
    } catch (err: any) {
      showToast(err?.message || 'প্রশ্নপত্র মুছে ফেলতে সমস্যা হয়েছে।');
    } finally {
      setBulkDeleting(false);
      setBulkDeleteProgress('');
    }
  };

  const handleImportLegacy = async () => {
    if (!uid || legacyPapers.length === 0) return;
    setMigrating(true);
    try {
      const count = await migrateLocalPapersToCloud(uid, legacyPapers);
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      setLegacyPapers([]);
      showToast(`${toBanglaDigits(count)} টি পুরনো প্রশ্নপত্র ক্লাউডে যুক্ত হয়েছে।`);
    } finally {
      setMigrating(false);
    }
  };

  const handleSort = (key: 'date' | 'questionCount') => {
    setSortConfig((current) => ({
      key,
      direction: current.key === key && current.direction === 'desc' ? 'asc' : 'desc',
    }));
  };

  const filteredAndSortedPapers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = savedQuestionPapers.filter((paper) => {
      const resolvedName =
        paper.madrasaName ||
        markazData.flatMap((m) => m.madrasas).find((mad) => mad.code === paper.madrasa)?.name ||
        paper.madrasa;

      const matchMarhala = !selectedMarhala || paper.marhala === selectedMarhala;
      const matchPara = !selectedParaGroup || paper.paraGroup === selectedParaGroup;
      const matchMarkaz =
        !selectedMarkaz ||
        selectedMarkaz === 'অন্যান্য' ||
        paper.markaz.includes(selectedMarkaz);
      const matchMadrasa =
        !selectedMadrasa ||
        selectedMadrasa === 'অন্যান্য' ||
        paper.madrasa === selectedMadrasa;
      const matchSearch =
        !q ||
        resolvedName.toLowerCase().includes(q) ||
        paper.madrasa.toLowerCase().includes(q) ||
        paper.markaz.toLowerCase().includes(q) ||
        (paper.examTitle || '').toLowerCase().includes(q);

      return matchMarhala && matchPara && matchMarkaz && matchMadrasa && matchSearch;
    });

    return [...filtered].sort((a, b) => {
      if (sortConfig.key === 'date') {
        const diff = a.createdAt.getTime() - b.createdAt.getTime();
        return sortConfig.direction === 'asc' ? diff : -diff;
      }
      const diff = a.quranQuestions.length - b.quranQuestions.length;
      return sortConfig.direction === 'asc' ? diff : -diff;
    });
  }, [
    savedQuestionPapers,
    selectedMarhala,
    selectedParaGroup,
    selectedMarkaz,
    selectedMadrasa,
    searchQuery,
    sortConfig,
  ]);

  const totalQuranQuestions = useMemo(
    () => savedQuestionPapers.reduce((sum, p) => sum + p.quranQuestions.length, 0),
    [savedQuestionPapers]
  );

  const visibleIds = useMemo(
    () => filteredAndSortedPapers.map((p) => p.id),
    [filteredAndSortedPapers]
  );
  const selectedVisibleCount = useMemo(
    () => visibleIds.filter((id) => selectedPaperIds.has(id)).length,
    [visibleIds, selectedPaperIds]
  );
  const allVisibleSelected =
    visibleIds.length > 0 && selectedVisibleCount === visibleIds.length;

  const toggleSelectAllVisible = () => {
    setSelectedPaperIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        visibleIds.forEach((id) => next.delete(id));
      } else {
        visibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  // Loading auth gate
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F6F7F6] flex flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="w-7 h-7 animate-spin text-teal-700" />
        <p className="text-sm font-medium">লোড হচ্ছে...</p>
      </div>
    );
  }

  // Unauthenticated sign-in gate
  if (!user) {
    return <AuthGate />;
  }

  const renderContent = () => {
    if (view === 'add') {
      return (
        <AddQuestion
          customQuestions={customQuestions}
          onBack={() => setView('list')}
          onSave={handleSavePaper}
          onOpenQuestionBank={() => setView('bank')}
        />
      );
    }

    if (view === 'edit' && activePaper) {
      return (
        <AddQuestion
          initialPaper={activePaper}
          customQuestions={customQuestions}
          onBack={() => setView('list')}
          onSave={handleSavePaper}
          onOpenQuestionBank={() => setView('bank')}
        />
      );
    }

    if (view === 'print') {
      return (
        <PrintablePaperView
          paper={activePaper}
          allPapers={allActivePapersLoaded ? allActivePapers : savedQuestionPapers}
          onSelectPaper={(paper) => setActivePaperId(paper.id)}
          onOpenPrintCenter={() => setActivePaperId(null)}
          onBack={() => setView('list')}
          onEdit={(paper) => {
            setActivePaperId(paper.id);
            setView('edit');
          }}
        />
      );
    }

    if (view === 'bank') {
      return (
        <QuestionBankManager
          ownerId={user.uid}
          customQuestions={customQuestions}
          loading={bankLoading}
        />
      );
    }

    if (view === 'bulk') {
      return (
        <Suspense
          fallback={
            <div className="bg-white border border-slate-200 rounded-xl p-10 flex flex-col items-center justify-center gap-2 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
              <p className="text-sm">বাল্ক জেনারেটর লোড হচ্ছে...</p>
            </div>
          }
        >
          <BulkGenerator
            ownerId={user.uid}
            activePapers={allActivePapers}
            activePapersLoaded={allActivePapersLoaded}
            activePapersError={allActivePapersError}
            onRefreshActivePapers={refreshAllActivePapers}
            customQuestions={customQuestions}
            onBatchSaved={(savedCount) => {
              void refreshAllActivePapers();
              if (savedCount > papersLimit) {
                setPapersLimit(Math.min(3500, savedCount + 100));
              }
              showToast(`${toBanglaDigits(savedCount)} টি প্রশ্নপত্র সফলভাবে ক্লাউডে সংরক্ষিত হয়েছে।`);
              setView('list');
            }}
            onOpenQuestionBank={() => setView('bank')}
          />
        </Suspense>
      );
    }

    return (
      <div className="space-y-6 max-w-7xl">
        {/* Legacy localStorage import notice */}
        {legacyPapers.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <CloudUpload className="w-5 h-5 text-amber-700 flex-shrink-0 mt-0.5" />
              <div className="text-sm text-amber-900">
                <p className="font-semibold">
                  এই ব্রাউজারে {toBanglaDigits(legacyPapers.length)} টি পুরনো প্রশ্নপত্র পাওয়া গেছে।
                </p>
                <p className="text-xs text-amber-800/90 mt-0.5">
                  ক্লাউড অ্যাকাউন্টে সংরক্ষণ করলে মোবাইল ও কম্পিউটার উভয় ডিভাইস থেকে দেখতে পারবেন।
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 self-end sm:self-center">
              <button
                onClick={handleImportLegacy}
                disabled={migrating}
                className="text-xs font-semibold bg-amber-700 hover:bg-amber-800 text-white px-3.5 py-2 rounded-lg transition-colors whitespace-nowrap"
              >
                {migrating ? 'ইমপোর্ট হচ্ছে...' : 'ক্লাউডে ইমপোর্ট করুন'}
              </button>
              <button
                onClick={() => setLegacyPapers([])}
                className="text-xs font-medium text-amber-800 hover:text-amber-950 px-2.5 py-2"
              >
                বাদ দিন
              </button>
            </div>
          </div>
        )}

        {/* Heading + Clean Unboxed Metrics */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">সংরক্ষিত প্রশ্নপত্র</h1>
            <p className="text-sm text-slate-500 mt-0.5">
              সকল ডিভাইস থেকে আপনার তৈরি প্রশ্নপত্র দেখুন, সম্পাদনা করুন ও A4 ফরম্যাটে প্রিন্ট করুন।
            </p>
          </div>

          <div className="flex items-center gap-6 text-sm border-t sm:border-t-0 pt-3 sm:pt-0 border-slate-200 tabular-nums">
            <div>
              <p className="text-xs text-slate-500">মোট প্রশ্নপত্র</p>
              <p className="text-lg font-bold text-slate-900">
                {toBanglaDigits(savedQuestionPapers.length)}
              </p>
            </div>
            <div className="w-px h-8 bg-slate-200" />
            <div>
              <p className="text-xs text-slate-500">কুরআন প্রশ্ন</p>
              <p className="text-lg font-bold text-slate-900">
                {toBanglaDigits(totalQuranQuestions)}
              </p>
            </div>
            <div className="w-px h-8 bg-slate-200" />
            <div>
              <p className="text-xs text-slate-500">কাস্টম ব্যাংক</p>
              <p className="text-lg font-bold text-slate-900">
                {toBanglaDigits(customQuestions.length)}
              </p>
            </div>
          </div>
        </div>

        {/* Filter Bar */}
        <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="মারকায, কোড বা জোন খুঁজুন..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />

            <select
              value={selectedMarhala}
              onChange={handleMarhalaChange}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="">সকল মারহালা</option>
              {marhalaData.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name}
                </option>
              ))}
            </select>

            <select
              value={selectedParaGroup}
              onChange={(e) => setSelectedParaGroup(e.target.value)}
              disabled={!selectedMarhala}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100 disabled:text-slate-400"
            >
              <option value="">সকল পাড়া গ্রুপ</option>
              {availableParaGroups.map((group) => (
                <option key={group} value={group}>
                  {group}
                </option>
              ))}
            </select>

            <select
              value={selectedMarkaz}
              onChange={handleMarkazChange}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="">সকল জোন (থানা)</option>
              {markazData.map((markaz) => (
                <option key={markaz.name} value={markaz.name}>
                  {markaz.name}
                </option>
              ))}
            </select>

            <select
              value={selectedMadrasa}
              onChange={(e) => setSelectedMadrasa(e.target.value)}
              disabled={!selectedMarkaz || selectedMarkaz === 'অন্যান্য'}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100 disabled:text-slate-400"
            >
              <option value="">সকল মারকায</option>
              {availableMadrasas.map((mad) => (
                <option key={mad.code} value={mad.code}>
                  {mad.code} - {mad.name}
                </option>
              ))}
            </select>
          </div>

          {hasActiveFilters && (
            <div className="flex items-center justify-between text-xs pt-1">
              <span className="text-slate-500 tabular-nums">
                ফলাফল: {toBanglaDigits(filteredAndSortedPapers.length)} টি প্রশ্নপত্র
              </span>
              <button
                onClick={resetFilters}
                className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:text-teal-900"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                ফিল্টার রিসেট
              </button>
            </div>
          )}
        </section>

        {/* Data List / Table */}
        {papersLoading ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 flex flex-col items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
            <p className="text-sm">প্রশ্নপত্র লোড হচ্ছে...</p>
          </div>
        ) : savedQuestionPapers.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 sm:p-14 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto">
              <BookOpen className="w-6 h-6" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h2 className="text-base font-bold text-slate-900">এখনো কোনো প্রশ্নপত্র নেই</h2>
              <p className="text-sm text-slate-500">
                ১৫ লাইন হাফেজী ম্যাপিং ব্যবহার করে আপনার প্রথম কুরআন পরীক্ষার প্রশ্নপত্র তৈরি করুন।
              </p>
            </div>
            <button
              onClick={() => setView('add')}
              className="inline-flex items-center gap-1.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold px-5 py-2.5 rounded-lg transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>নতুন প্রশ্নপত্র তৈরি করুন</span>
            </button>
          </div>
        ) : (
          <>
            {/* Bulk Selection & Delete Bar */}
            {filteredAndSortedPapers.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs sm:text-sm">
                <div className="flex items-center gap-3 flex-wrap">
                  <label className="inline-flex items-center gap-2 font-medium text-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      aria-label="সব প্রশ্নপত্র নির্বাচন করুন"
                      className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>
                      সব নির্বাচন করুন ({toBanglaDigits(visibleIds.length)} টি)
                    </span>
                  </label>
                  {selectedPaperIds.size > 0 && (
                    <span className="text-xs font-semibold text-teal-800 tabular-nums">
                      নির্বাচিত: {toBanglaDigits(selectedPaperIds.size)} টি
                      <button
                        type="button"
                        onClick={() => setSelectedPaperIds(new Set())}
                        className="ml-2 text-slate-500 hover:text-slate-800 font-medium underline underline-offset-2"
                      >
                        বাতিল
                      </button>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {selectedPaperIds.size > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setBulkDeleteTarget({
                          mode: 'selected',
                          ids: Array.from(selectedPaperIds),
                          title: `নির্বাচিত ${toBanglaDigits(selectedPaperIds.size)} টি প্রশ্নপত্র মুছে ফেলবেন?`,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>নির্বাচিত মুছুন ({toBanglaDigits(selectedPaperIds.size)})</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setBulkDeleteTarget({
                        mode: 'all',
                        ids: visibleIds,
                        title: hasActiveFilters
                          ? `ফিল্টারকৃত সব ${toBanglaDigits(visibleIds.length)} টি প্রশ্নপত্র মুছে ফেলবেন?`
                          : `তালিকার সব ${toBanglaDigits(visibleIds.length)} টি প্রশ্নপত্র মুছে ফেলবেন?`,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white hover:bg-red-50 text-red-700 border border-red-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {hasActiveFilters
                        ? `দৃশ্যমান সব মুছুন (${toBanglaDigits(visibleIds.length)})`
                        : `সব প্রশ্ন মুছুন (${toBanglaDigits(visibleIds.length)})`}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* Mobile Card List */}
            <div className="md:hidden space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-600 px-1">
                <span className="tabular-nums">
                  মোট {toBanglaDigits(filteredAndSortedPapers.length)} টি
                </span>
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => handleSort('date')}
                    className="inline-flex items-center gap-1 font-semibold text-slate-700"
                  >
                    <ArrowUpDown className="w-3 h-3" />
                    তারিখ {sortConfig.key === 'date' ? (sortConfig.direction === 'asc' ? '↑' : '↓') : ''}
                  </button>
                  <button
                    onClick={() => handleSort('questionCount')}
                    className="inline-flex items-center gap-1 font-semibold text-slate-700"
                  >
                    <ArrowUpDown className="w-3 h-3" />
                    প্রশ্ন {sortConfig.key === 'questionCount' ? (sortConfig.direction === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </div>
              </div>

              {filteredAndSortedPapers.map((paper) => {
                const displayName =
                  paper.madrasaName ||
                  markazData.flatMap((m) => m.madrasas).find((mad) => mad.code === paper.madrasa)
                    ?.name ||
                  paper.madrasa;

                return (
                  <article
                    key={paper.id}
                    className={`border rounded-xl p-4 space-y-2.5 transition-colors ${
                      selectedPaperIds.has(paper.id)
                        ? 'bg-teal-50/40 border-teal-300'
                        : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex items-start gap-2.5 min-w-0 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedPaperIds.has(paper.id)}
                          onChange={() => toggleSelectPaper(paper.id)}
                          aria-label={`${displayName} নির্বাচন করুন`}
                          className="h-4 w-4 mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600 flex-shrink-0"
                        />
                        <h3 className="text-sm font-bold text-slate-900 leading-snug">
                          {displayName}
                        </h3>
                      </label>
                      <span className="text-xs text-slate-500 whitespace-nowrap tabular-nums">
                        {paper.createdAt.toLocaleDateString('bn-BD')}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed tabular-nums">
                      {paper.markaz} · {paper.marhala} · পাড়া {paper.paraGroup} ·{' '}
                      {toBanglaDigits(paper.quranQuestions.length)} টি কুরআন প্রশ্ন
                    </p>

                    <div className="pt-2.5 border-t border-slate-100 flex items-center justify-end gap-3 text-xs font-semibold">
                      <button
                        onClick={() => {
                          setActivePaperId(paper.id);
                          setView('print');
                        }}
                        className="inline-flex items-center gap-1 text-teal-700 hover:text-teal-900"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        দেখুন / প্রিন্ট
                      </button>
                      <button
                        onClick={() => {
                          setActivePaperId(paper.id);
                          setView('edit');
                        }}
                        className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-900"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        সম্পাদনা
                      </button>
                      {paperToDelete === paper.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => handleDeletePaper(paper.id)}
                            className="bg-red-600 text-white px-2.5 py-1 rounded-md"
                          >
                            নিশ্চিত
                          </button>
                          <button
                            onClick={() => setPaperToDelete(null)}
                            className="bg-slate-100 text-slate-700 px-2 py-1 rounded-md"
                          >
                            না
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setPaperToDelete(paper.id)}
                          className="inline-flex items-center gap-1 text-red-600 hover:text-red-800"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          মুছুন
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}

              {filteredAndSortedPapers.length === 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                  অনুসন্ধান অনুযায়ী কোনো প্রশ্নপত্র পাওয়া যায়নি।
                </div>
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs font-semibold text-slate-600 bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th scope="col" className="w-10 pl-4 pr-1 py-3">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        aria-label="সব প্রশ্নপত্র নির্বাচন করুন"
                        className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 align-middle"
                      />
                    </th>
                    <th
                      scope="col"
                      className="px-5 py-3 cursor-pointer hover:text-slate-900 select-none whitespace-nowrap"
                      onClick={() => handleSort('date')}
                    >
                      তারিখ{' '}
                      {sortConfig.key === 'date'
                        ? sortConfig.direction === 'asc'
                          ? '↑'
                          : '↓'
                        : ''}
                    </th>
                    <th scope="col" className="px-5 py-3">
                      মারকায
                    </th>
                    <th scope="col" className="px-5 py-3 whitespace-nowrap">
                      জোন (থানা)
                    </th>
                    <th scope="col" className="px-5 py-3 whitespace-nowrap">
                      মারহালা / পাড়া
                    </th>
                    <th
                      scope="col"
                      className="px-5 py-3 text-right cursor-pointer hover:text-slate-900 select-none whitespace-nowrap"
                      onClick={() => handleSort('questionCount')}
                    >
                      প্রশ্ন সংখ্যা{' '}
                      {sortConfig.key === 'questionCount'
                        ? sortConfig.direction === 'asc'
                          ? '↑'
                          : '↓'
                        : ''}
                    </th>
                    <th scope="col" className="px-5 py-3 text-right whitespace-nowrap">
                      কার্যক্রম
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAndSortedPapers.map((paper) => {
                    const displayName =
                      paper.madrasaName ||
                      markazData
                        .flatMap((m) => m.madrasas)
                        .find((mad) => mad.code === paper.madrasa)?.name ||
                      paper.madrasa;

                    const isChecked = selectedPaperIds.has(paper.id);
                    return (
                      <tr
                        key={paper.id}
                        className={`transition-colors ${
                          isChecked ? 'bg-teal-50/50 hover:bg-teal-50/80' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="pl-4 pr-1 py-3.5">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelectPaper(paper.id)}
                            aria-label={`${displayName} নির্বাচন করুন`}
                            className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 align-middle"
                          />
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-slate-600 tabular-nums">
                          {paper.createdAt.toLocaleDateString('bn-BD')}
                        </td>
                        <td className="px-5 py-3.5 font-semibold text-slate-900 max-w-xs">
                          <div className="truncate">{displayName}</div>
                          {paper.examTitle && (
                            <div className="text-xs font-normal text-slate-500 truncate mt-0.5">
                              {paper.examTitle}
                            </div>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-slate-700 whitespace-nowrap">
                          {paper.markaz}
                        </td>
                        <td className="px-5 py-3.5 text-slate-600 whitespace-nowrap tabular-nums">
                          {paper.marhala} · {paper.paraGroup}
                        </td>
                        <td className="px-5 py-3.5 text-right text-slate-800 font-medium tabular-nums whitespace-nowrap">
                          {toBanglaDigits(paper.quranQuestions.length)} টি
                        </td>
                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => {
                                setActivePaperId(paper.id);
                                setView('print');
                              }}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900 hover:bg-teal-50 px-2.5 py-1.5 rounded-lg transition-colors"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              দেখুন ও প্রিন্ট
                            </button>
                            <button
                              onClick={() => {
                                setActivePaperId(paper.id);
                                setView('edit');
                              }}
                              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                              aria-label="সম্পাদনা"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            {paperToDelete === paper.id ? (
                              <div className="inline-flex items-center gap-1 ml-1">
                                <button
                                  onClick={() => handleDeletePaper(paper.id)}
                                  className="text-xs bg-red-600 hover:bg-red-700 text-white px-2 py-1 rounded-md font-medium"
                                >
                                  নিশ্চিত
                                </button>
                                <button
                                  onClick={() => setPaperToDelete(null)}
                                  className="text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 px-2 py-1 rounded-md"
                                >
                                  না
                                </button>
                              </div>
                            ) : (
                              <button
                                onClick={() => setPaperToDelete(paper.id)}
                                className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                aria-label="মুছে ফেলুন"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredAndSortedPapers.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-center py-10 text-slate-500 text-sm">
                        আপনার অনুসন্ধান অনুযায়ী কোনো প্রশ্নপত্র পাওয়া যায়নি।
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {savedQuestionPapers.length >= papersLimit && papersLimit < 3500 && (
              <div className="flex justify-center pt-2">
                <button
                  onClick={() => setPapersLimit((curr) => Math.min(3500, curr + 500))}
                  className="text-xs sm:text-sm font-semibold text-teal-800 bg-white border border-slate-300 hover:bg-slate-50 px-5 py-2.5 rounded-lg transition-colors"
                >
                  আরও প্রশ্নপত্র লোড করুন (বর্তমান সীমা: {toBanglaDigits(papersLimit)})
                </button>
              </div>
            )}
          </>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-screen bg-[#F6F7F6] overflow-hidden print:block print:h-auto print:overflow-visible print:bg-white">
      <Sidebar
        activeView={view}
        onNavigate={(nextView) => {
          if (nextView === 'print') {
            setActivePaperId(null);
          }
          setView(nextView);
        }}
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        paperCount={savedQuestionPapers.length}
      />

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden print:block print:overflow-visible">
        <Header
          activeView={view}
          onMenuClick={() => setIsSidebarOpen(true)}
          onNewPaperClick={() => setView('add')}
        />

        {!emailVerified && !verifyBannerDismissed && (
          <div className="no-print print:hidden bg-amber-50 border-b border-amber-200 px-4 sm:px-6 py-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs sm:text-sm text-amber-900">
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-medium">
                    আপনার ইমেইল এখনো ভেরিফাই হয়নি। নতুন প্রশ্ন সংরক্ষণ, সম্পাদনা বা মুছতে অনুগ্রহ করে ইমেইল ভেরিফাই করুন।
                  </p>
                  {authSuccess && <p className="text-xs text-teal-800 font-medium">{authSuccess}</p>}
                  {authError && <p className="text-xs text-red-700 font-medium">{authError}</p>}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                <button
                  type="button"
                  disabled={resendingEmail}
                  onClick={async () => {
                    setResendingEmail(true);
                    await resendVerificationEmail();
                    setResendingEmail(false);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 disabled:opacity-60"
                >
                  {resendingEmail ? 'পাঠানো হচ্ছে...' : 'আবার ইমেইল পাঠান'}
                </button>
                <button
                  type="button"
                  disabled={verifyingEmail}
                  onClick={async () => {
                    setVerifyingEmail(true);
                    const verified = await refreshVerificationStatus();
                    setVerifyingEmail(false);
                    if (verified) {
                      clearAuthMessages();
                      showToast('ইমেইল সফলভাবে ভেরিফাই হয়েছে!');
                    } else {
                      showToast('এখনো ভেরিফাই হয়নি। ইমেইলের লিংকে ক্লিক করে আবার চেষ্টা করুন।');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  {verifyingEmail && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>ভেরিফাই হয়েছে, রিফ্রেশ করুন</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVerifyBannerDismissed(true)}
                  aria-label="বার্তা বন্ধ করুন"
                  className="p-1 text-amber-700 hover:text-amber-900 rounded"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}

        <main className="flex-1 overflow-x-hidden overflow-y-auto p-4 sm:p-6 print:p-0 print:overflow-visible">
          {renderContent()}
        </main>

        <Footer />
      </div>

      {/* Bulk Delete Confirmation Modal */}
      {bulkDeleteTarget && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-delete-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
                <div>
                  <h3 id="bulk-delete-title" className="text-base font-bold text-slate-900">
                    {bulkDeleteTarget.title}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    এই কাজটি আর ফেরানো যাবে না।
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => setBulkDeleteTarget(null)}
                aria-label="বন্ধ করুন"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-4 text-sm text-slate-700 space-y-2">
              <p>
                ক্লাউড থেকে মোট{' '}
                <strong className="text-slate-900 tabular-nums">
                  {toBanglaDigits(bulkDeleteTarget.ids.length)} টি
                </strong>{' '}
                প্রশ্নপত্র স্থায়ীভাবে মুছে ফেলা হবে।
              </p>
              <p className="text-xs text-slate-500">
                মুছে ফেলা প্রশ্নপত্রগুলোর আয়াত/মুতাশাবিহাত স্থানগুলো পরবর্তী বাল্ক বা মারকায জেনারেটে পুনরায় ব্যবহারের জন্য মুক্ত করে দেওয়া হবে।
              </p>
              {bulkDeleting && bulkDeleteProgress && (
                <div className="pt-2 flex items-center gap-2 text-xs font-semibold text-teal-800">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span className="tabular-nums">{bulkDeleteProgress}</span>
                </div>
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => setBulkDeleteTarget(null)}
                className="px-4 py-2 text-xs sm:text-sm font-medium bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-lg disabled:opacity-50"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={handleConfirmBulkDelete}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg disabled:opacity-60"
              >
                {bulkDeleting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>হ্যাঁ, মুছে ফেলুন</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subtle toast notification */}
      {toast && (
        <div className="no-print fixed bottom-5 right-5 z-50 bg-slate-900 text-white text-sm font-medium px-4 py-3 rounded-xl flex items-center gap-2 border border-slate-700">
          <CheckCircle2 className="w-4 h-4 text-teal-400 flex-shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
};

const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <FirebaseProvider>
        <DashboardApp />
      </FirebaseProvider>
    </ErrorBoundary>
  );
};

export default App;
