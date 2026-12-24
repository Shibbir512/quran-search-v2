import React, { useState, useMemo } from 'react';
import { ArrowLeft, Search, Trash2, Plus, X, Loader2, Scissors, Undo2, BookOpen } from 'lucide-react';
import QuranSearchTool from './QuranSearchTool';
import QuestionSelectionModal, { type ModalQuestionItem } from './QuestionSelectionModal';
import { MushafPageViewer, type MushafApplyPayload } from './MushafPageViewer';
import { markazData, marhalaData, type Madrasa } from '../utils/madrasaData';
import { tajweedQuestions, duaMasalaQuestions } from '../utils/questionData';
import type { CustomQuestion, QuranQuestion, SavedQuestionPaper } from '../types';
import type { PaperInput } from '../utils/questionService';
import { LIMITS } from '../utils/questionService';
import { toBanglaDigits } from '../utils/surahData';
import { smartTrimArabicAyahs } from '../utils/arabicTrim';
import { loadActiveMushafDataset } from '../utils/mushafDataStore';
import type { MushafDataset } from '../utils/mushafTypes';
import { parseQuestionRef } from '../utils/mushafLayout';

interface AddQuestionProps {
  initialPaper?: SavedQuestionPaper | null;
  customQuestions: CustomQuestion[];
  onBack: () => void;
  onSave: (paper: PaperInput, existingPaperId?: string) => Promise<void>;
  onOpenQuestionBank: () => void;
}

const AddQuestion: React.FC<AddQuestionProps> = ({
  initialPaper,
  customQuestions,
  onBack,
  onSave,
  onOpenQuestionBank,
}) => {
  const isEditing = Boolean(initialPaper);

  // Determine if initial paper used manual madrasa/markaz entry
  const initialMarkazObj = initialPaper
    ? markazData.find((m) => m.name === initialPaper.markaz)
    : undefined;
  const initialMadrasaExists = initialMarkazObj
    ? initialMarkazObj.madrasas.some((mad) => mad.code === initialPaper?.madrasa)
    : false;
  const startsManual = Boolean(initialPaper && (!initialMarkazObj || !initialMadrasaExists));

  const [examTitle, setExamTitle] = useState(initialPaper?.examTitle || '');
  const [selectedMarhala, setSelectedMarhala] = useState(initialPaper?.marhala || '');
  const [selectedParaGroup, setSelectedParaGroup] = useState(initialPaper?.paraGroup || '');
  const [selectedMarkaz, setSelectedMarkaz] = useState(
    initialPaper ? (initialMarkazObj ? initialPaper.markaz : 'অন্যান্য') : ''
  );
  const [selectedMadrasa, setSelectedMadrasa] = useState(
    initialPaper ? (initialMadrasaExists ? initialPaper.madrasa : 'অন্যান্য') : ''
  );
  const [availableMadrasas, setAvailableMadrasas] = useState<Madrasa[]>(
    initialMarkazObj ? initialMarkazObj.madrasas : []
  );

  const [isManualEntry, setIsManualEntry] = useState(startsManual);
  const [customMarkaz, setCustomMarkaz] = useState(
    startsManual ? initialPaper?.markaz || '' : ''
  );
  const [customMadrasa, setCustomMadrasa] = useState(
    startsManual ? initialPaper?.madrasaName || initialPaper?.madrasa || '' : ''
  );

  const [questions, setQuestions] = useState<QuranQuestion[]>(
    initialPaper && initialPaper.quranQuestions.length > 0
      ? initialPaper.quranQuestions
      : [{ id: 1, surah: '', ayat: '', page: '', text: '' }]
  );

  const [selectedTajweedIds, setSelectedTajweedIds] = useState<string[]>(
    initialPaper?.tajweedQuestionIds || []
  );
  const [selectedDuaMasalaIds, setSelectedDuaMasalaIds] = useState<string[]>(
    initialPaper?.duaMasalaQuestionIds || []
  );

  const [isSearchToolOpen, setSearchToolOpen] = useState(false);
  const [targetQuestionId, setTargetQuestionId] = useState<number | null>(null);
  const [isTajweedModalOpen, setTajweedModalOpen] = useState(false);
  const [isDuaMasalaModalOpen, setDuaMasalaModalOpen] = useState(false);

  const [validationError, setValidationError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [previousTexts, setPreviousTexts] = useState<Record<number, string>>({});
  const [unchangedTrimIds, setUnchangedTrimIds] = useState<Record<number, boolean>>({});
  const [mushafModalQuestionId, setMushafModalQuestionId] = useState<number | null>(null);
  const [mushafDataset, setMushafDataset] = useState<MushafDataset | null>(null);
  const [mushafLoading, setMushafLoading] = useState(false);
  const [mushafError, setMushafError] = useState<string | null>(null);

  // Merge built-in + custom cloud questions
  const allTajweedOptions: ModalQuestionItem[] = useMemo(() => {
    const builtIn = tajweedQuestions.map((q) => ({ id: q.id, text: q.text, isCustom: false }));
    const custom = customQuestions
      .filter((q) => q.category === 'tajweed')
      .map((q) => ({ id: q.id, text: q.text, isCustom: true }));
    return [...custom, ...builtIn];
  }, [customQuestions]);

  const allDuaMasalaOptions: ModalQuestionItem[] = useMemo(() => {
    const builtIn = duaMasalaQuestions.map((q) => ({
      id: q.id,
      text: q.text,
      type: q.type,
      isCustom: false,
    }));
    const custom = customQuestions
      .filter((q) => q.category === 'dua' || q.category === 'masala')
      .map((q) => ({
        id: q.id,
        text: q.text,
        type: (q.category === 'dua' ? 'দোয়া' : 'মাসআলা') as 'দোয়া' | 'মাসআলা',
        isCustom: true,
      }));
    return [...custom, ...builtIn];
  }, [customQuestions]);

  // Preserve snapshot items if an old question was removed from the bank
  const selectedTajweedItems = useMemo(() => {
    return selectedTajweedIds
      .map((id) => {
        const live = allTajweedOptions.find((o) => o.id === id);
        if (live) return live;
        const snap = initialPaper?.tajweedSnapshot?.find((s) => s.id === id);
        return snap ? { id: snap.id, text: snap.text } : null;
      })
      .filter(Boolean) as ModalQuestionItem[];
  }, [selectedTajweedIds, allTajweedOptions, initialPaper]);

  const selectedDuaMasalaItems = useMemo(() => {
    return selectedDuaMasalaIds
      .map((id) => {
        const live = allDuaMasalaOptions.find((o) => o.id === id);
        if (live) return live;
        const snap = initialPaper?.duaMasalaSnapshot?.find((s) => s.id === id);
        return snap ? { id: snap.id, type: snap.type, text: snap.text } : null;
      })
      .filter(Boolean) as ModalQuestionItem[];
  }, [selectedDuaMasalaIds, allDuaMasalaOptions, initialPaper]);

  const availableParaGroups = marhalaData.find((m) => m.name === selectedMarhala)?.paraGroups || [];

  const handleMarhalaChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setSelectedMarhala(e.target.value);
    setSelectedParaGroup('');
  };

  const handleMarkazChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const markazName = e.target.value;
    setSelectedMarkaz(markazName);
    if (markazName === 'অন্যান্য') {
      setAvailableMadrasas([]);
      setIsManualEntry(true);
    } else {
      const markaz = markazData.find((m) => m.name === markazName);
      setAvailableMadrasas(markaz ? markaz.madrasas : []);
      setSelectedMadrasa('');
      setCustomMarkaz('');
      setCustomMadrasa('');
      setIsManualEntry(false);
    }
  };

  const handleAddQuestion = () => {
    if (questions.length >= LIMITS.quranQuestions) {
      setValidationError(`একটি প্রশ্নপত্রে সর্বোচ্চ ${toBanglaDigits(LIMITS.quranQuestions)} টি কুরআন প্রশ্ন যোগ করা যাবে।`);
      return;
    }
    const newId = questions.length > 0 ? Math.max(...questions.map((q) => q.id)) + 1 : 1;
    setQuestions([...questions, { id: newId, surah: '', ayat: '', page: '', text: '' }]);
  };

  const clearTrimMeta = (id: number) => {
    setPreviousTexts((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setUnchangedTrimIds((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const handleRemoveQuestion = (id: number) => {
    setQuestions(questions.filter((q) => q.id !== id));
    clearTrimMeta(id);
  };

  const handleInputChange = (
    id: number,
    field: keyof Omit<QuranQuestion, 'id'>,
    value: string
  ) => {
    setQuestions(questions.map((q) => (q.id === id ? { ...q, [field]: value } : q)));
    if (field === 'text') {
      clearTrimMeta(id);
    }
  };

  const hasManualSeparator = (text: string): boolean =>
    /\.\.\.|…|-----/.test(text);

  const handleSmartTrimQuestion = (id: number) => {
    const target = questions.find((q) => q.id === id);
    if (!target || !target.text.trim()) return;

    // W5: Never overwrite a manual 2-part selection that already contains a separator (...)
    if (hasManualSeparator(target.text)) {
      setUnchangedTrimIds((prev) => ({ ...prev, [id]: true }));
      return;
    }

    const normalizedOriginal = target.text.trim().replace(/\s+/g, ' ');
    const trimmed = smartTrimArabicAyahs(target.text);

    if (trimmed === normalizedOriginal) {
      setUnchangedTrimIds((prev) => ({ ...prev, [id]: true }));
      return;
    }

    setPreviousTexts((prev) => ({ ...prev, [id]: target.text }));
    setUnchangedTrimIds((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setQuestions(questions.map((q) => (q.id === id ? { ...q, text: trimmed } : q)));
  };

  const handleUndoTrimQuestion = (id: number) => {
    const prevText = previousTexts[id];
    if (prevText === undefined) return;
    setQuestions(questions.map((q) => (q.id === id ? { ...q, text: prevText } : q)));
    clearTrimMeta(id);
  };

  const openSearchTool = (id: number) => {
    setTargetQuestionId(id);
    setSearchToolOpen(true);
  };

  const handleDataFetched = (data: { page: string; surah: string; ayat: string; text: string }) => {
    if (targetQuestionId === null) return;
    setQuestions(
      questions.map((q) =>
        q.id === targetQuestionId
          ? { ...q, surah: data.surah, ayat: data.ayat, page: data.page, text: data.text }
          : q
      )
    );
    clearTrimMeta(targetQuestionId);
    setSearchToolOpen(false);
    setTargetQuestionId(null);
  };

  const openMushafModal = async (id: number) => {
    setMushafModalQuestionId(id);
    setMushafError(null);
    if (mushafDataset || mushafLoading) return;
    setMushafLoading(true);
    try {
      const ds = await loadActiveMushafDataset();
      setMushafDataset(ds);
    } catch (err: any) {
      setMushafError(err?.message || '১৫-লাইন মুসহাফ ডাটা লোড করা যায়নি।');
    } finally {
      setMushafLoading(false);
    }
  };

  const handleApplyFromMushaf = (payload: MushafApplyPayload) => {
    if (mushafModalQuestionId === null) return;
    const qId = mushafModalQuestionId;
    const existing = questions.find((q) => q.id === qId);

    if (existing && existing.text.trim() && existing.text !== payload.text) {
      setPreviousTexts((prev) => ({ ...prev, [qId]: existing.text }));
    }
    setUnchangedTrimIds((prev) => {
      if (!(qId in prev)) return prev;
      const next = { ...prev };
      delete next[qId];
      return next;
    });
    setQuestions((prev) =>
      prev.map((q) =>
        q.id === qId
          ? { ...q, surah: payload.surah, ayat: payload.ayat, page: payload.page, text: payload.text }
          : q
      )
    );
    setMushafModalQuestionId(null);
  };

  const handleSave = async () => {
    setValidationError(null);

    const finalMarkazName =
      isManualEntry || selectedMarkaz === 'অন্যান্য' ? customMarkaz.trim() : selectedMarkaz;
    const isMadrasaManual =
      isManualEntry || selectedMarkaz === 'অন্যান্য' || selectedMadrasa === 'অন্যান্য';
    const finalMadrasaCode = isMadrasaManual ? customMadrasa.trim() : selectedMadrasa;
    const resolvedMadrasaObj = !isMadrasaManual
      ? availableMadrasas.find((m) => m.code === selectedMadrasa)
      : undefined;
    const finalMadrasaName = resolvedMadrasaObj ? resolvedMadrasaObj.name : finalMadrasaCode;

    if (!selectedMarhala || !selectedParaGroup || !finalMarkazName || !finalMadrasaCode) {
      setValidationError('অনুগ্রহ করে মারহালা, পাড়া গ্রুপ, জোন (থানা) এবং মারকায পূরণ করুন।');
      return;
    }

    if (
      questions.some(
        (q) => !q.surah.trim() || !q.ayat.trim() || !q.page.trim() || !q.text.trim()
      )
    ) {
      setValidationError('অনুগ্রহ করে সকল কুরআন প্রশ্নের সূরা, আয়াত, পৃষ্ঠা এবং আরবি টেক্সট পূরণ করুন।');
      return;
    }

    setSaving(true);
    try {
      await onSave(
        {
          marhala: selectedMarhala,
          paraGroup: selectedParaGroup,
          markaz: finalMarkazName,
          madrasa: finalMadrasaCode,
          madrasaName: finalMadrasaName,
          examTitle: examTitle.trim(),
          quranQuestions: questions,
          tajweedQuestionIds: selectedTajweedIds,
          duaMasalaQuestionIds: selectedDuaMasalaIds,
          tajweedSnapshot: selectedTajweedItems.map((i) => ({ id: i.id, text: i.text })),
          duaMasalaSnapshot: selectedDuaMasalaItems.map((i) => ({
            id: i.id,
            type: i.type || 'মাসআলা',
            text: i.text,
          })),
        },
        initialPaper?.id
      );
    } catch (err: any) {
      setValidationError(err?.message || 'প্রশ্নপত্র সংরক্ষণ করতে সমস্যা হয়েছে।');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {isSearchToolOpen && (
        <QuranSearchTool
          onClose={() => setSearchToolOpen(false)}
          onDataFetched={handleDataFetched}
        />
      )}
      {isTajweedModalOpen && (
        <QuestionSelectionModal
          title="তাজবীদ প্রশ্ন নির্বাচন করুন"
          questions={allTajweedOptions}
          selectedIds={selectedTajweedIds}
          onClose={() => setTajweedModalOpen(false)}
          onSave={setSelectedTajweedIds}
          onManageBank={onOpenQuestionBank}
        />
      )}
      {isDuaMasalaModalOpen && (
        <QuestionSelectionModal
          title="দোয়া ও মাসআলা প্রশ্ন নির্বাচন করুন"
          questions={allDuaMasalaOptions}
          selectedIds={selectedDuaMasalaIds}
          onClose={() => setDuaMasalaModalOpen(false)}
          onSave={setSelectedDuaMasalaIds}
          onManageBank={onOpenQuestionBank}
        />
      )}
      {mushafModalQuestionId !== null && (() => {
        const activeQ = questions.find((q) => q.id === mushafModalQuestionId);
        const activeQIdx = questions.findIndex((q) => q.id === mushafModalQuestionId);
        const parsed = parseQuestionRef(activeQ?.surah, activeQ?.ayat, activeQ?.page);
        const initialSel =
          parsed.surah && parsed.fromAyah && parsed.toAyah
            ? {
                start: { surah: parsed.surah, ayah: parsed.fromAyah },
                end: { surah: parsed.surah, ayah: parsed.toAyah },
              }
            : null;
        return (
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px] flex justify-center items-center p-2 sm:p-4 z-50">
            <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[94vh] flex flex-col overflow-hidden">
              <header className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-slate-900">
                    ১৫-লাইন মুসহাফ পেইজ ভিউ — {toBanglaDigits(activeQIdx >= 0 ? activeQIdx + 1 : 1)} নং প্রশ্ন
                  </h3>
                  <p className="text-xs text-slate-500">
                    শুরু ও শেষ আয়াতে ক্লিক করে প্রশ্নের নির্ধারিত অংশ নির্বাচন করুন (পৃষ্ঠা বদলালেও রেঞ্জ বজায় থাকবে)।
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMushafModalQuestionId(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
                  aria-label="বন্ধ করুন"
                >
                  <X className="w-5 h-5" />
                </button>
              </header>

              <main className="p-3 sm:p-4 flex-1 overflow-y-auto bg-slate-50/40">
                {mushafLoading ? (
                  <div className="py-20 flex flex-col items-center justify-center gap-2.5 text-slate-500">
                    <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
                    <span className="text-sm font-medium">১৫-লাইন মুসহাফ লোড হচ্ছে...</span>
                  </div>
                ) : mushafError ? (
                  <div className="p-6 text-center space-y-3">
                    <p className="text-sm text-red-700">{mushafError}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setMushafError(null);
                        setMushafLoading(true);
                        loadActiveMushafDataset()
                          .then((ds) => setMushafDataset(ds))
                          .catch((err: any) =>
                            setMushafError(err?.message || '১৫-লাইন মুসহাফ ডাটা লোড করা যায়নি।')
                          )
                          .finally(() => setMushafLoading(false));
                      }}
                      className="px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg"
                    >
                      আবার চেষ্টা করুন
                    </button>
                  </div>
                ) : mushafDataset ? (
                  <MushafPageViewer
                    mushafDataset={mushafDataset}
                    targetPage={parsed.printPage || 3}
                    initialSelection={initialSel}
                    initialViewMode="mushaf"
                    selectable
                    showApplyBar
                    defaultUseSmartTrim
                    applyButtonLabel="এই প্রশ্নে প্রয়োগ করুন"
                    canvasMaxHeightClass="max-h-[48vh]"
                    onApplySelection={handleApplyFromMushaf}
                  />
                ) : null}
              </main>
            </div>
          </div>
        );
      })()}

      <div className="max-w-4xl space-y-6">
        {/* Header Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
              {isEditing ? 'প্রশ্নপত্র সম্পাদনা করুন' : 'নতুন প্রশ্নপত্র তৈরি করুন'}
            </h1>
            <p className="text-sm text-slate-500 mt-0.5">
              ১৫ লাইন হাফেজী ম্যাপিং থেকে নির্ভুল আয়াত যুক্ত করুন ও ক্লাউডে সংরক্ষণ করুন।
            </p>
          </div>

          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 hover:text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 px-3.5 py-2 rounded-lg transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>তালিকায় ফিরুন</span>
          </button>
        </div>

        {validationError && (
          <div className="p-3.5 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm flex items-center justify-between gap-3">
            <span>{validationError}</span>
            <button onClick={() => setValidationError(null)} className="text-red-500 hover:text-red-800">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Madrasa Metadata Section */}
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">মারকায ও পরীক্ষার তথ্য</h2>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              পরীক্ষার শিরোনাম (ঐচ্ছিক — A5 Landscape প্রিন্টে দেখাবে)
            </label>
            <input
              type="text"
              value={examTitle}
              onChange={(e) => setExamTitle(e.target.value)}
              maxLength={LIMITS.examTitle}
              placeholder="উদাহরণ: বার্ষিক কেন্দ্রীয় পরীক্ষা — ১৪৪৭ হিজরী"
              className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">মারহালা</label>
              <select
                value={selectedMarhala}
                onChange={handleMarhalaChange}
                className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="">মারহালা নির্বাচন করুন</option>
                {marhalaData.map((marhala) => (
                  <option key={marhala.name} value={marhala.name}>
                    {marhala.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">পাড়া গ্রুপ</label>
              <select
                value={selectedParaGroup}
                onChange={(e) => setSelectedParaGroup(e.target.value)}
                disabled={!selectedMarhala}
                className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100 disabled:text-slate-400"
              >
                <option value="">পাড়া গ্রুপ নির্বাচন করুন</option>
                {availableParaGroups.map((group) => (
                  <option key={group} value={group}>
                    {group}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 cursor-pointer text-xs sm:text-sm text-slate-700 font-medium pt-1">
            <input
              type="checkbox"
              checked={isManualEntry}
              onChange={(e) => setIsManualEntry(e.target.checked)}
              className="h-4 w-4 text-teal-700 border-slate-300 rounded focus:ring-teal-600"
            />
            <span>তালিকায় নাম না থাকলে নিজে টাইপ করুন</span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            {isManualEntry ? (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">জোনের নাম (থানা)</label>
                  <input
                    type="text"
                    placeholder="থানা ভিত্তিক জোনের নাম লিখুন"
                    value={customMarkaz}
                    onChange={(e) => setCustomMarkaz(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">মারকাযের নাম</label>
                  <input
                    type="text"
                    placeholder="মারকাযের নাম লিখুন"
                    value={customMadrasa}
                    onChange={(e) => setCustomMadrasa(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">জোন (থানা)</label>
                  <select
                    value={selectedMarkaz}
                    onChange={handleMarkazChange}
                    className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                  >
                    <option value="">জোন (থানা) নির্বাচন করুন</option>
                    {markazData.map((markaz) => (
                      <option key={markaz.name} value={markaz.name}>
                        {markaz.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">মারকায</label>
                  <select
                    value={selectedMadrasa}
                    onChange={(e) => {
                      if (e.target.value === 'অন্যান্য') {
                        setCustomMadrasa('');
                      }
                      setSelectedMadrasa(e.target.value);
                    }}
                    disabled={!selectedMarkaz}
                    className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100 disabled:text-slate-400"
                  >
                    <option value="">মারকায নির্বাচন করুন</option>
                    {availableMadrasas.map((madrasa) => (
                      <option key={madrasa.code} value={madrasa.code}>
                        {madrasa.code} - {madrasa.name}
                      </option>
                    ))}
                    <option value="অন্যান্য">অন্যান্য (নিজে লিখুন)</option>
                  </select>
                </div>

                {selectedMadrasa === 'অন্যান্য' && (
                  <div className="sm:col-span-2">
                    <input
                      type="text"
                      placeholder="মারকাযের নাম লিখুন..."
                      value={customMadrasa}
                      onChange={(e) => setCustomMadrasa(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {/* Quran Questions Section */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              কুরআন তিলাওয়াতের প্রশ্নসমূহ ({toBanglaDigits(questions.length)})
            </h2>
            <button
              type="button"
              onClick={handleAddQuestion}
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-teal-700 hover:text-teal-900 hover:bg-teal-50 px-3 py-1.5 rounded-lg transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>নতুন প্রশ্ন</span>
            </button>
          </div>

          <div className="space-y-4">
            {questions.map((question, index) => (
              <div
                key={question.id}
                className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <h3 className="text-sm font-bold text-slate-800">
                    {toBanglaDigits(index + 1)} নং প্রশ্ন
                  </h3>

                  <div className="flex flex-wrap items-center gap-2">
                    {previousTexts[question.id] !== undefined && (
                      <button
                        type="button"
                        onClick={() => handleUndoTrimQuestion(question.id)}
                        className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                        <span>আগের অবস্থায় ফিরুন</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openMushafModal(question.id)}
                      className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>মুসহাফ ভিউ</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSmartTrimQuestion(question.id)}
                      disabled={!question.text.trim() || hasManualSeparator(question.text)}
                      title={
                        hasManualSeparator(question.text)
                          ? 'ইতিমধ্যে ম্যানুয়াল বিভাজক (...) আছে — অটো-ট্রিম বন্ধ রাখা হয়েছে'
                          : 'শুরুর ৮ শব্দ ও শেষের ৬ শব্দ রেখে সংক্ষিপ্ত করুন'
                      }
                      className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium bg-white hover:bg-teal-50 disabled:bg-slate-100 disabled:text-slate-400 text-teal-800 border border-teal-200 disabled:border-slate-200 px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Scissors className="w-3.5 h-3.5" />
                      <span>সংক্ষিপ্ত করুন</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openSearchTool(question.id)}
                      className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold bg-teal-700 hover:bg-teal-800 text-white px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>হাফেজী আয়াত খুঁজুন</span>
                    </button>
                    {questions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveQuestion(question.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                        aria-label="প্রশ্ন মুছুন"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
                  <div>
                    <label className="text-xs font-medium text-slate-600 mb-1 block">সূরা নং</label>
                    <input
                      type="text"
                      placeholder="যেমন: 2"
                      value={question.surah}
                      onChange={(e) => handleInputChange(question.id, 'surah', e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-600 mb-1 block">আয়াত নং</label>
                    <input
                      type="text"
                      placeholder="যেমন: 1-5"
                      value={question.ayat}
                      onChange={(e) => handleInputChange(question.id, 'ayat', e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-600 mb-1 block">পৃষ্ঠা নং</label>
                    <input
                      type="text"
                      placeholder="যেমন: 23"
                      value={question.page}
                      onChange={(e) => handleInputChange(question.id, 'page', e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="text-xs font-medium text-slate-600">আরবি টেক্সট</label>
                    {previousTexts[question.id] !== undefined ? (
                      <span className="text-xs text-teal-700 font-medium">
                        স্মার্ট সংক্ষিপ্ত প্রয়োগ করা হয়েছে
                      </span>
                    ) : unchangedTrimIds[question.id] ? (
                      <span className="text-xs text-slate-500">
                        টেক্সটটি ছোট হওয়ায় কাটার প্রয়োজন নেই
                      </span>
                    ) : null}
                  </div>
                  <textarea
                    placeholder="কুরআনের আয়াত এখানে দেখাবে অথবা সরাসরি লিখুন..."
                    value={question.text}
                    onChange={(e) => handleInputChange(question.id, 'text', e.target.value)}
                    className="w-full p-3 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 h-28 resize-y font-arabic text-xl sm:text-2xl leading-[2] bg-slate-50/50"
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Tajweed & Dua/Masala Selection */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                তাজবীদ ({toBanglaDigits(selectedTajweedItems.length)})
              </h3>
              <button
                type="button"
                onClick={() => setTajweedModalOpen(true)}
                className="text-xs font-semibold text-teal-700 hover:text-teal-900 hover:bg-teal-50 px-2.5 py-1.5 rounded-lg transition-colors whitespace-nowrap"
              >
                + নির্বাচন করুন
              </button>
            </div>

            {selectedTajweedItems.length === 0 ? (
              <p className="text-xs text-slate-400 py-3">কোনো তাজবীদ প্রশ্ন যুক্ত করা হয়নি।</p>
            ) : (
              <ul className="divide-y divide-slate-100 border-t border-slate-100">
                {selectedTajweedItems.map((q) => (
                  <li key={q.id} className="py-2 flex items-start justify-between gap-2 text-sm text-slate-700">
                    <span className="leading-snug">{q.text}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedTajweedIds((ids) => ids.filter((item) => item !== q.id))
                      }
                      className="text-slate-400 hover:text-red-600 p-0.5 flex-shrink-0"
                      aria-label="বাদ দিন"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                দোয়া ও মাসআলা ({toBanglaDigits(selectedDuaMasalaItems.length)})
              </h3>
              <button
                type="button"
                onClick={() => setDuaMasalaModalOpen(true)}
                className="text-xs font-semibold text-teal-700 hover:text-teal-900 hover:bg-teal-50 px-2.5 py-1.5 rounded-lg transition-colors whitespace-nowrap"
              >
                + নির্বাচন করুন
              </button>
            </div>

            {selectedDuaMasalaItems.length === 0 ? (
              <p className="text-xs text-slate-400 py-3">কোনো দোয়া বা মাসআলা যুক্ত করা হয়নি।</p>
            ) : (
              <ul className="divide-y divide-slate-100 border-t border-slate-100">
                {selectedDuaMasalaItems.map((q) => (
                  <li key={q.id} className="py-2 flex items-start justify-between gap-2 text-sm text-slate-700">
                    <span className="leading-snug">
                      {q.type && <span className="font-semibold text-slate-900">({q.type}) </span>}
                      {q.text}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedDuaMasalaIds((ids) => ids.filter((item) => item !== q.id))
                      }
                      className="text-slate-400 hover:text-red-600 p-0.5 flex-shrink-0"
                      aria-label="বাদ দিন"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Bottom Actions */}
        <div className="flex flex-col-reverse sm:flex-row justify-end gap-3 pt-4 border-t border-slate-200">
          <button
            type="button"
            onClick={onBack}
            className="w-full sm:w-auto px-6 py-2.5 text-sm font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg transition-colors"
          >
            বাতিল
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-8 py-2.5 text-sm font-semibold bg-teal-700 hover:bg-teal-800 disabled:bg-slate-400 text-white rounded-lg transition-colors"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{saving ? 'সংরক্ষণ হচ্ছে...' : isEditing ? 'পরিবর্তন সংরক্ষণ করুন' : 'সংরক্ষণ করুন'}</span>
          </button>
        </div>
      </div>
    </>
  );
};

export default AddQuestion;
