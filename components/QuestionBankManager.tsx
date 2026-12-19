import React, { useState } from 'react';
import { Plus, Pencil, Trash2, Check, X, Search } from 'lucide-react';
import { tajweedQuestions, duaMasalaQuestions } from '../utils/questionData';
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

const categoryLabel: Record<CustomQuestionCategory, string> = {
  tajweed: 'তাজবীদ',
  dua: 'দোয়া',
  masala: 'মাসআলা',
};

const QuestionBankManager: React.FC<QuestionBankManagerProps> = ({
  ownerId,
  customQuestions,
  loading,
}) => {
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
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

  const defaultItems: Array<{ id: string; category: CustomQuestionCategory; text: string; isCustom: false }> = [
    ...tajweedQuestions.map((q) => ({ id: q.id, category: 'tajweed' as const, text: q.text, isCustom: false as const })),
    ...duaMasalaQuestions.map((q) => ({
      id: q.id,
      category: (q.type === 'দোয়া' ? 'dua' : 'masala') as CustomQuestionCategory,
      text: q.text,
      isCustom: false as const,
    })),
  ];

  const customItems = customQuestions.map((q) => ({
    ...q,
    isCustom: true as const,
  }));

  const normalizedSearch = searchTerm.trim().toLowerCase();

  const filterList = <T extends { category: CustomQuestionCategory; text: string }>(items: T[]) =>
    items.filter(
      (item) =>
        (activeTab === 'all' || item.category === activeTab) &&
        (!normalizedSearch || item.text.toLowerCase().includes(normalizedSearch))
    );

  const visibleCustom = filterList(customItems);
  const visibleDefault = filterList(defaultItems);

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

      {/* Filter bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start overflow-x-auto max-w-full">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-white text-slate-900'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="প্রশ্ন খুঁজুন..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>
      </div>

      {/* Custom Questions Section */}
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
          <div className="p-8 text-center text-sm text-slate-500">
            কোনো কাস্টম প্রশ্ন পাওয়া যায়নি। উপরের ফর্ম থেকে নতুন প্রশ্ন যোগ করুন।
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
                      <p className="text-sm text-slate-900 leading-relaxed">{q.text}</p>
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

      {/* Built-in Default Questions */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-800">ডিফল্ট প্রশ্নসমূহ</h3>
          <span className="text-xs text-slate-500 tabular-nums">
            {toBanglaDigits(visibleDefault.length)} টি
          </span>
        </div>

        <div className="divide-y divide-slate-100">
          {visibleDefault.map((q) => (
            <div key={q.id} className="px-4 sm:px-6 py-3">
              <p className="text-sm text-slate-800 leading-relaxed">{q.text}</p>
              <p className="text-xs text-slate-500 mt-0.5">
                {categoryLabel[q.category]} · ডিফল্ট
              </p>
            </div>
          ))}
          {visibleDefault.length === 0 && (
            <div className="p-6 text-center text-sm text-slate-500">
              কোনো ডিফল্ট প্রশ্ন পাওয়া যায়নি।
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default QuestionBankManager;
