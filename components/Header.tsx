import React from 'react';
import { Menu, Plus } from 'lucide-react';
import type { AppView } from '../types';

interface HeaderProps {
  activeView: AppView;
  onMenuClick: () => void;
  onNewPaperClick: () => void;
}

const viewTitles: Record<AppView, string> = {
  list: 'প্রশ্ন তালিকা',
  add: 'নতুন প্রশ্নপত্র',
  edit: 'প্রশ্নপত্র সম্পাদনা',
  bulk: 'বাল্ক জেনারেটর',
  print: 'প্রিন্ট সেকশন',
  bank: 'প্রশ্ন ব্যাংক',
};

const Header: React.FC<HeaderProps> = ({ activeView, onMenuClick, onNewPaperClick }) => {
  return (
    <header className="no-print h-16 bg-white border-b border-slate-200 flex items-center justify-between gap-4 px-4 sm:px-6 flex-shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={onMenuClick}
          className="md:hidden p-2 -ml-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100"
          aria-label="মেনু খুলুন"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 min-w-0 text-sm">
          <span className="hidden sm:inline text-slate-500 truncate whitespace-nowrap">
            তানযীমূল মাদারিসিল ক্বাওমিয়া নরসিংদী
          </span>
          <span className="hidden sm:inline text-slate-300">/</span>
          <span className="font-semibold text-slate-900 truncate whitespace-nowrap">
            {viewTitles[activeView]}
          </span>
        </div>
      </div>

      {activeView !== 'add' && activeView !== 'edit' && (
        <button
          onClick={onNewPaperClick}
          className="inline-flex items-center gap-1.5 bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-semibold px-3.5 py-2 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>প্রশ্ন যোগ করুন</span>
        </button>
      )}
    </header>
  );
};

export default Header;
