import React from 'react';
import { BookOpen, FilePlus2, Printer, ListChecks, LogOut, X, Sparkles } from 'lucide-react';
import type { AppView, NavItem } from '../types';
import { useFirebaseAuth } from './FirebaseAuthContext';
import emblemImg from '../src/assets/images/madrasa_board_emblem_1797670489278.jpg';

interface SidebarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  isOpen?: boolean;
  onClose?: () => void;
  paperCount: number;
}

const navItems: NavItem[] = [
  { id: 'list', name: 'প্রশ্ন তালিকা', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'add', name: 'নতুন প্রশ্নপত্র', icon: <FilePlus2 className="w-4 h-4" /> },
  { id: 'bulk', name: 'বাল্ক জেনারেটর', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'print', name: 'প্রিন্ট সেকশন', icon: <Printer className="w-4 h-4" /> },
  { id: 'bank', name: 'প্রশ্ন ব্যাংক', icon: <ListChecks className="w-4 h-4" /> },
];

const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  onNavigate,
  isOpen = false,
  onClose,
}) => {
  const { signOutUser, user } = useFirebaseAuth();

  const effectiveActive = activeView === 'edit' ? 'list' : activeView;

  return (
    <>
      {isOpen && (
        <div
          className="fixed inset-0 bg-slate-900/40 z-40 md:hidden no-print"
          onClick={onClose}
        />
      )}

      <aside
        className={`no-print fixed inset-y-0 left-0 z-50 w-64 flex-shrink-0 bg-white border-r border-slate-200 flex flex-col transform transition-transform duration-200 ease-out md:relative md:translate-x-0 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Block */}
        <div className="h-16 px-4 border-b border-slate-200 flex items-center justify-between gap-2">
          <button
            onClick={() => {
              onNavigate('list');
              onClose?.();
            }}
            className="flex items-center gap-2.5 min-w-0 text-left"
          >
            <img
              src={emblemImg}
              alt="বোর্ড লোগো"
              className="w-9 h-9 rounded-lg object-contain border border-slate-200/80 p-0.5 flex-shrink-0 bg-white"
              referrerPolicy="no-referrer"
            />
            <span className="text-sm font-bold text-slate-900 truncate whitespace-nowrap">
              তানযীম প্রশ্ন ব্যাংক
            </span>
          </button>

          {onClose && (
            <button
              onClick={onClose}
              className="md:hidden p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              aria-label="মেনু বন্ধ করুন"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const isActive = effectiveActive === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  onNavigate(item.id);
                  onClose?.();
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-teal-50 text-teal-800 font-semibold'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className={isActive ? 'text-teal-700' : 'text-slate-400'}>{item.icon}</span>
                <span>{item.name}</span>
              </button>
            );
          })}
        </nav>

        {/* User Account Footer */}
        <div className="p-3 border-t border-slate-200 space-y-2">
          {user && (
            <div className="flex items-center gap-2.5 px-2.5 py-1.5">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'ব্যবহারকারী'}
                  className="w-8 h-8 rounded-full object-cover flex-shrink-0 border border-slate-200"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-teal-100 text-teal-800 font-bold text-xs flex items-center justify-center flex-shrink-0">
                  {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-slate-900 truncate">
                  {user.displayName || 'ব্যবহারকারী'}
                </p>
                <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
              </div>
            </div>
          )}

          <button
            onClick={signOutUser}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-lg text-sm font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            <span>লগআউট</span>
          </button>
        </div>
      </aside>
    </>
  );
};

export default Sidebar;
