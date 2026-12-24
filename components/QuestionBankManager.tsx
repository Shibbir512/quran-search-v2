import React, { useState, useMemo } from 'react';
import { Plus, Pencil, Trash2, Check, X, Search, RotateCcw } from 'lucide-react';
import {
  tajweed1Questions,
  tajweed2Questions,
  masala1Questions,
  masala2Questions,
  type QuestionBankGroup,
} from '../utils/questionData';
import {
  createCustomQuestion,
  updateCustomQuestion,
  deleteCustomQuestion,
  LIMITS,
} from '../utils/questionService';
import type { CustomQuestion, CustomQuestionCategory } from '../types';
import { toBanglaDigits } from '../utils/surahData';

interface QuestionBankManagerProps {
  ownerId: string;
  customQuestions: CustomQuestion[];
  loading: boolean;
}

type FilterTab = 'all' | CustomQuestionCategory;
type SourceFilter = 'all' | 'custom' | 'default';

const categoryLabel: Record<CustomQuestionCategory, string> = {
  tajweed: 'তাজবীদ',
  dua: 'দোয়া',
  masala: 'মাসআলা',
};

const bankGroupLabel: Record<QuestionBankGroup, string> = {
  tajweed1: 'তাজবীদ ১',
  tajweed2: 'তাজবীদ ২',
  masala1: 'মাসায়েল ১',
  masala2: 'মাসায়েল ২',
};

const bankGroupSubtitle: Record<QuestionBankGroup, string> = {
  tajweed1: 'তাজবীদের ১ নং প্রশ্ন এখান থেকে নির্বাচিত হয়',
  tajweed2: 'তাজবীদের ২ নং প্রশ্ন এখান থেকে নির্বাচিত হয়',
  masala1: 'মাসায়েলের ১ নং প্রশ্ন এখান থেকে নির্বাচিত হয়',
  masala2: 'মাসায়েলের ২ নং প্রশ্ন এখান থেকে নির্বাচিত হয়',
};

const bankGroupOrder: QuestionBankGroup[] = [
  'tajweed1',
  'tajweed2',
  'masala1',
  'masala2',
];

const normalizeSearch = (value: string): string =>
  value
    .normalize('NFC')
    .replace(/\u09AF\u09BC/g, '\u09DF') // য় -> য়
    .replace(/\u09A1\u09BC/g, '\u09DC') // ড় -> ড়
    .replace(/\u09A2\u09BC/g, '\u09DD') // ঢ় -> ঢ়
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const escapeRegex = (str: string): string =>
  str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildBanglaHighlightRegex = (query: string): RegExp | null => {
  const normalized = normalizeSearch(query);
  if (!normalized) return null;
  const pattern = escapeRegex(normalized)
    .replace(/\u09DF/g, '(?:\u09DF|\u09AF\u09BC)')
    .replace(/\u09DC/g, '(?:\u09DC|\u09A1\u09BC)')
    .replace(/\u09DD/g, '(?:\u09DD|\u09A2\u09BC)')
    .replace(/ /g, '\\s+');
  return new RegExp(`(${pattern})`, 'gi');
};

const renderHighlightedText = (text: string, query: string): React.ReactNode => {
  const regex = buildBanglaHighlightRegex(query);
  if (!regex) return text;
  const parts = text.split(regex);
  if (parts.length === 1) return text;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="bg-amber-100 text-slate-900 rounded px-0.5">
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
};

const QuestionBankManager: React.FC<QuestionBankManagerProps> = ({
  ownerId,
  customQuestions,
  loading,
}) => {
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // Add form state
  const [newCategory, setNewCategory] = useState<CustomQuestionCategory>('tajweed');
  const [newText, setNewText] = useState('');
  const [savingNew, setSavingNew] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<CustomQuestionCategory>('tajweed');
  const [editText, setEditText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete confirm state
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmed = newText.trim();
    if (!trimmed) {
      setFormError('প্রশ্নের বিবরণ লিখুন।');
      return;
    }
    if (trimmed.length > LIMITS.customQuestionText) {
      setFormError(`সর্বোচ্চ ${toBanglaDigits(LIMITS.customQuestionText)} অক্ষর লেখা যাবে।`);
      return;
    }
    setSavingNew(true);
    try {
      await createCustomQuestion(ownerId, newCategory, trimmed);
      setNewText('');
    } catch (err: any) {
      setFormError(err?.message || 'প্রশ্ন সংরক্ষণ করতে সমস্যা হয়েছে।');
    } finally {
      setSavingNew(false);
    }
  };

  const startEdit = (q: CustomQuestion) => {
    setEditingId(q.id);
    setEditCategory(q.category);
    setEditText(q.text);
  };

  const handleSaveEdit = async () => {
    if (!editingId) return;
    const trimmed = editText.trim();
    if (!trimmed) return;
    setSavingEdit(true);
    try {
      await updateCustomQuestion(editingId, editCategory, trimmed);
      setEditingId(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (id: string) => {
    await deleteCustomQuestion(id);
    setDeleteId(null);
  };

  const defaultItems = useMemo(
    () => [
      ...tajweed1Questions.map((q) => ({
        id: q.id,
        category: 'tajweed' as CustomQuestionCategory,
        group: 'tajweed1' as QuestionBankGroup,
        text: q.text,
        isCustom: false as const,
      })),
      ...tajweed2Questions.map((q) => ({
        id: q.id,
        category: 'tajweed' as CustomQuestionCategory,
        group: 'tajweed2' as QuestionBankGroup,
        text: q.text,
        isCustom: false as const,
      })),
      ...masala1Questions.map((q) => ({
        id: q.id,
        category: 'masala' as CustomQuestionCategory,
        group: 'masala1' as QuestionBankGroup,
        text: q.text,
        isCustom: false as const,
      })),
      ...masala2Questions.map((q) => ({
        id: q.id,
        category: 'masala' as CustomQuestionCategory,
        group: 'masala2' as QuestionBankGroup,
        text: q.text,
        isCustom: false as const,
      })),
    ],
    []
  );

  const customItems = useMemo(
    () =>
      customQuestions.map((q) => ({
        ...q,
        isCustom: true as const,
      })),
    [customQuestions]
  );

  const normalizedSearch = useMemo(() => normalizeSearch(searchTerm), [searchTerm]);

  const countsSourcePool = useMemo(() => {
    if (sourceFilter === 'custom') return customItems;
    if (sourceFilter === 'default') return defaultItems;
    return [...customItems, ...defaultItems];
  }, [sourceFilter, customItems, defaultItems]);

  const categoryCounts = useMemo(() => {
    const counts: Record<FilterTab, number> = {
      all: 0,
      tajweed: 0,
      dua: 0,
      masala: 0,
    };
    countsSourcePool.forEach((item) => {
      counts.all += 1;
      counts[item.category] += 1;
    });
    return counts;
  }, [countsSourcePool]);

  const matchesFilters = (item: {
    category: CustomQuestionCategory;
    group?: QuestionBankGroup;
    text: string;
    isCustom: boolean;
  }) => {
    if (activeTab !== 'all' && item.category !== activeTab) return false;
    if (!normalizedSearch) return true;
    const sourceLabel = item.isCustom ? 'কাস্টম' : 'ডিফল্ট';
    const groupText = item.group ? bankGroupLabel[item.group] : '';
    const haystack = normalizeSearch(
      `${item.text} ${categoryLabel[item.category]} ${groupText} ${sourceLabel}`
    );
    return haystack.includes(normalizedSearch);
  };

  const visibleCustom =
    sourceFilter === 'default' ? [] : customItems.filter(matchesFilters);
  const visibleDefault =
    sourceFilter === 'custom' ? [] : defaultItems.filter(matchesFilters);

  const hasActiveFilters =
    activeTab !== 'all' || sourceFilter !== 'all' || normalizedSearch.length > 0;

  const totalVisibleCount = visibleCustom.length + visibleDefault.length;

  const resetFilters = () => {
    setActiveTab('all');
    setSourceFilter('all');
    setSearchTerm('');
  };

  const tabs: { id: FilterTab; label: string }[] = [
    { id: 'all', label: 'সব প্রশ্ন' },
    { id: 'tajweed', label: 'তাজবীদ' },
    { id: 'dua', label: 'দোয়া' },
    { id: 'masala', label: 'মাসআলা' },
  ];

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Page Title */}
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900">কাস্টম প্রশ্ন ব্যাংক</h1>
        <p className="text-sm text-slate-500 mt-1">
          তাজবীদ, দোয়া ও মাসআলার নিজস্ব প্রশ্ন যোগ করুন—এগুলো আপনার ক্লাউড অ্যাকাউন্টে সংরক্ষিত থাকবে এবং যেকোনো প্রশ্নপত্রে ব্যবহার করা যাবে।
        </p>
      </div>

      {/* Add new custom question card */}
      <form
        onSubmit={handleAdd}
        className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4"
      >
        <h2 className="text-sm font-semibold text-slate-800">নতুন প্রশ্ন যোগ করুন</h2>

        {formError && (
          <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm">
            {formError}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-slate-600 mb-1">বিভাগ</label>
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as CustomQuestionCategory)}
              className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="tajweed">তাজবীদ</option>
              <option value="dua">দোয়া</option>
              <option value="masala">মাসআলা</option>
            </select>
          </div>

          <div className="sm:col-span-7">
            <label className="block text-xs font-medium text-slate-600 mb-1">প্রশ্নের বিবরণ</label>
            <input
              type="text"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              maxLength={LIMITS.customQuestionText}
              placeholder="উদাহরণ: ইকলাবের হরফ কয়টি ও উদাহরণ দাও?"
              className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="sm:col-span-2 flex items-end">
            <button
              type="submit"
              disabled={savingNew || !newText.trim()}
              className="w-full inline-flex items-center justify-center gap-1.5 bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white text-sm font-semibold py-2.5 px-4 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{savingNew ? 'যোগ হচ্ছে...' : 'যোগ করুন'}</span>
            </button>
          </div>
        </div>
      </form>

      {/* Filter & Search bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="ক্যাটাগরি ফিল্টার"
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start overflow-x-auto max-w-full"
          >
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-white text-teal-800 font-semibold border border-slate-200/80'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`text-[11px] tabular-nums ${
                      isActive ? 'text-teal-700' : 'text-slate-400'
                    }`}
                  >
                    ({toBanglaDigits(categoryCounts[tab.id])})
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 lg:min-w-[380px]">
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as SourceFilter)}
              aria-label="উৎস অনুযায়ী ফিল্টার"
              className="sm:w-36 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="all">সব উৎস</option>
              <option value="custom">শুধু কাস্টম</option>
              <option value="default">শুধু ডিফল্ট</option>
            </select>

            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="প্রশ্ন বা বিভাগ লিখুন..."
                aria-label="প্রশ্ন খুঁজুন"
                className="w-full pl-9 pr-9 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  aria-label="সার্চ মুছুন"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 rounded"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        {hasActiveFilters && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
            <span className="text-slate-600 tabular-nums">
              ফলাফল: <strong className="text-slate-900">{toBanglaDigits(totalVisibleCount)}</strong> টি প্রশ্ন
              {sourceFilter === 'all' && (
                <span className="text-slate-500">
                  {' '}
                  (কাস্টম: {toBanglaDigits(visibleCustom.length)}, ডিফল্ট: {toBanglaDigits(visibleDefault.length)})
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:text-teal-900"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>ফিল্টার রিসেট</span>
            </button>
          </div>
        )}
      </section>

      {/* Custom Questions Section */}
      {sourceFilter !== 'default' && (
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-800">আপনার কাস্টম প্রশ্ন</h3>
          <span className="text-xs text-slate-500 tabular-nums">
            {toBanglaDigits(visibleCustom.length)} টি
          </span>
        </div>

        {loading ? (
          <div className="p-6 text-center text-sm text-slate-500">লোড হচ্ছে...</div>
        ) : visibleCustom.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 space-y-2">
            <p>
              {hasActiveFilters
                ? 'নির্বাচিত ফিল্টার বা অনুসন্ধান অনুযায়ী কোনো কাস্টম প্রশ্ন পাওয়া যায়নি।'
                : 'কোনো কাস্টম প্রশ্ন পাওয়া যায়নি। উপরের ফর্ম থেকে নতুন প্রশ্ন যোগ করুন।'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-semibold text-teal-700 hover:text-teal-900 underline underline-offset-2"
              >
                সব ফিল্টার রিসেট করুন
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {visibleCustom.map((q) => (
              <div key={q.id} className="px-4 sm:px-6 py-3.5 hover:bg-slate-50/70 transition-colors">
                {editingId === q.id ? (
                  <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
                    <select
                      value={editCategory}
                      onChange={(e) => setEditCategory(e.target.value as CustomQuestionCategory)}
                      className="px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="tajweed">তাজবীদ</option>
                      <option value="dua">দোয়া</option>
                      <option value="masala">মাসআলা</option>
                    </select>
                    <input
                      type="text"
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      maxLength={LIMITS.customQuestionText}
                      className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                    <div className="flex items-center gap-2 justify-end">
                      <button
                        onClick={handleSaveEdit}
                        disabled={savingEdit}
                        className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800"
                      >
                        <Check className="w-3.5 h-3.5" />
                        সংরক্ষণ
                      </button>
                      <button
                        onClick={() => setEditingId(null)}
                        className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200"
                      >
                        <X className="w-3.5 h-3.5" />
                        বাতিল
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm text-slate-900 leading-relaxed">
                        {renderHighlightedText(q.text, searchTerm)}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {categoryLabel[q.category]} · কাস্টম
                      </p>
                    </div>

                    <div className="flex items-center gap-2 self-end sm:self-center flex-shrink-0">
                      {deleteId === q.id ? (
                        <>
                          <button
                            onClick={() => handleDelete(q.id)}
                            className="text-xs bg-red-600 hover:bg-red-700 text-white px-2.5 py-1.5 rounded-md font-medium"
                          >
                            নিশ্চিত মুছুন
                          </button>
                          <button
                            onClick={() => setDeleteId(null)}
                            className="text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 px-2.5 py-1.5 rounded-md"
                          >
                            না
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            onClick={() => startEdit(q)}
                            className="p-2 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-lg transition-colors"
                            aria-label="সম্পাদনা"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => setDeleteId(q.id)}
                            className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                            aria-label="মুছে ফেলুন"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      )}

      {/* Built-in Default Questions grouped by Tajweed 1/2 & Masala 1/2 */}
      {sourceFilter !== 'custom' && (
      <div className="space-y-4">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-sm font-semibold text-slate-800">ডিফল্ট প্রশ্ন ব্যাংক (তাজবীদ ১/২ ও মাসায়েল ১/২)</h3>
          <span className="text-xs text-slate-500 tabular-nums">
            মোট {toBanglaDigits(visibleDefault.length)} টি
          </span>
        </div>

        {visibleDefault.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-sm text-slate-500 space-y-2">
            <p>
              {hasActiveFilters
                ? 'নির্বাচিত ফিল্টার বা অনুসন্ধান অনুযায়ী কোনো ডিফল্ট প্রশ্ন পাওয়া যায়নি।'
                : 'কোনো ডিফল্ট প্রশ্ন পাওয়া যায়নি।'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-semibold text-teal-700 hover:text-teal-900 underline underline-offset-2"
              >
                সব ফিল্টার রিসেট করুন
              </button>
            )}
          </div>
        ) : (
          bankGroupOrder.map((grp) => {
            const grpItems = visibleDefault.filter((item) => item.group === grp);
            if (grpItems.length === 0) return null;
            return (
              <div key={grp} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 bg-teal-50/50 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-teal-900">{bankGroupLabel[grp]}</h4>
                    <p className="text-[11px] text-teal-800/80">{bankGroupSubtitle[grp]}</p>
                  </div>
                  <span className="text-xs font-semibold text-teal-800 bg-white border border-teal-200 px-2.5 py-0.5 rounded-full tabular-nums">
                    {toBanglaDigits(grpItems.length)} টি
                  </span>
                </div>

                <div className="divide-y divide-slate-100">
                  {grpItems.map((q, idx) => (
                    <div key={q.id} className="px-4 sm:px-6 py-3 flex items-start gap-3">
                      <span className="text-xs font-semibold text-slate-400 tabular-nums pt-0.5 w-6 flex-shrink-0">
                        {toBanglaDigits(idx + 1)}.
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm text-slate-800 leading-relaxed">
                          {renderHighlightedText(q.text, searchTerm)}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {bankGroupLabel[grp]} · {categoryLabel[q.category]} · ডিফল্ট
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>
      )}
    </div>
  );
};

export default QuestionBankManager;
