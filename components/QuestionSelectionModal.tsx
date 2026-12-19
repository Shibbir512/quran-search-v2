import React, { useState } from 'react';
import { X, Search } from 'lucide-react';
import { toBanglaDigits } from '../utils/surahData';

export interface ModalQuestionItem {
  id: string;
  text: string;
  type?: 'দোয়া' | 'মাসআলা';
  isCustom?: boolean;
}

interface QuestionSelectionModalProps {
  title: string;
  questions: ModalQuestionItem[];
  selectedIds: string[];
  onClose: () => void;
  onSave: (selectedIds: string[]) => void;
  onManageBank?: () => void;
}

const QuestionSelectionModal: React.FC<QuestionSelectionModalProps> = ({
  title,
  questions,
  selectedIds,
  onClose,
  onSave,
  onManageBank,
}) => {
  const [currentSelectedIds, setCurrentSelectedIds] = useState<Set<string>>(new Set(selectedIds));
  const [searchTerm, setSearchTerm] = useState('');

  const handleToggle = (id: string) => {
    setCurrentSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSave = () => {
    onSave(Array.from(currentSelectedIds));
    onClose();
  };

  const normalized = searchTerm.trim().toLowerCase();
  const filteredQuestions = questions.filter((q) =>
    q.text.toLowerCase().includes(normalized)
  );

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px] flex justify-center items-end sm:items-center p-0 sm:p-4 z-50 no-print">
      <div className="bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <header className="px-4 sm:px-6 py-4 border-b border-slate-200 flex justify-between items-center bg-white">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">{title}</h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              মোট {toBanglaDigits(questions.length)} টি প্রশ্ন উপলব্ধ
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg p-1.5 transition-colors"
            aria-label="বন্ধ করুন"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        <main className="p-4 sm:p-6 flex-1 overflow-y-auto space-y-3">
          <div className="flex flex-col sm:flex-row gap-2 sm:items-center justify-between">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="প্রশ্ন অনুসন্ধান করুন..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            {onManageBank && (
              <button
                onClick={() => {
                  onClose();
                  onManageBank();
                }}
                className="text-xs font-semibold text-teal-700 hover:text-teal-900 px-3 py-2 rounded-lg hover:bg-teal-50 whitespace-nowrap self-start sm:self-auto"
              >
                + প্রশ্ন ব্যাংক পরিচালনা
              </button>
            )}
          </div>

          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
            {filteredQuestions.map((question) => {
              const checked = currentSelectedIds.has(question.id);
              return (
                <label
                  key={question.id}
                  className={`flex items-start gap-3 p-3.5 cursor-pointer transition-colors ${
                    checked ? 'bg-teal-50/50 hover:bg-teal-50/80' : 'hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => handleToggle(question.id)}
                    className="h-4 w-4 mt-1 rounded border-slate-300 text-teal-700 focus:ring-teal-600 flex-shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-slate-800 leading-relaxed">{question.text}</p>
                    {(question.type || question.isCustom) && (
                      <p className="text-xs text-slate-500 mt-0.5">
                        {[question.type, question.isCustom ? 'কাস্টম' : 'ডিফল্ট']
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                  </div>
                </label>
              );
            })}
            {filteredQuestions.length === 0 && (
              <p className="text-center text-slate-500 py-8 text-sm">কোনো প্রশ্ন পাওয়া যায়নি।</p>
            )}
          </div>
        </main>

        <footer className="px-4 sm:px-6 py-3.5 border-t border-slate-200 flex flex-col-reverse sm:flex-row justify-end gap-2.5 bg-slate-50">
          <button
            onClick={onClose}
            className="w-full sm:w-auto px-5 py-2.5 text-sm font-medium bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg transition-colors"
          >
            বাতিল
          </button>
          <button
            onClick={handleSave}
            className="w-full sm:w-auto px-5 py-2.5 text-sm font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap"
          >
            সংরক্ষণ করুন ({toBanglaDigits(currentSelectedIds.size)})
          </button>
        </footer>
      </div>
    </div>
  );
};

export default QuestionSelectionModal;
