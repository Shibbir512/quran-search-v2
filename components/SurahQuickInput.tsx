import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  getSurahByNumber,
  parseBanglaOrEnglishInt,
  surahList,
  toBanglaDigits,
  toEnglishDigits,
} from '../utils/surahData';
import { detectSurahAyahShorthand } from '../utils/surahAyahInputParser';

interface SurahQuickInputProps {
  /** Selected Surah number (1..114) or `null` */
  value: number | null;
  /** Called when user picks a Surah from dropdown or types a valid Surah number (1..114) */
  onChange: (surah: number | null) => void;
  /** Called immediately when user types/pastes shorthand like `2:220-222` or `২:২২০–২২২` */
  onShorthandDetected?: (shorthand: { surah: number; fromAyah: number; toAyah: number }) => void;
  /** Called when user presses Enter on a valid Surah (or shorthand) */
  onEnterCommit?: (surah: number) => void;
  placeholder?: string;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  widthClass?: string;
  disabled?: boolean;
}

/**
 * Type-or-select Surah combobox supporting:
 * - Surah number (`1..114`, English or Bengali digits)
 * - Bengali or Arabic Surah name search
 * - Shorthand paste/type (`"2:220-222"`, `"২:২২০–২২২"`)
 * - Keyboard navigation (`ArrowUp`/`ArrowDown`/`Enter`/`Escape`)
 */
export const SurahQuickInput: React.FC<SurahQuickInputProps> = ({
  value,
  onChange,
  onShorthandDetected,
  onEnterCommit,
  placeholder = 'সূরা নং বা নাম',
  ariaLabel = 'সূরা',
  size = 'md',
  widthClass = 'w-full',
  disabled = false,
}) => {
  const formatSurah = (num: number | null) => {
    if (!num) return '';
    const info = getSurahByNumber(num);
    if (!info) return String(num);
    return size === 'sm'
      ? `${toBanglaDigits(info.number)}. ${info.nameBn}`
      : `${toBanglaDigits(info.number)}. ${info.nameBn} (${info.nameAr})`;
  };

  const [text, setText] = useState<string>(() => formatSurah(value));
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState<number>(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setText(formatSurah(value));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, size]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setHighlightIdx(-1);
        focusedRef.current = false;
        setText(formatSurah(value));
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, value, size]);

  useEffect(() => {
    if (!open || highlightIdx < 0 || !listRef.current) return;
    const el = listRef.current.children[highlightIdx] as HTMLElement | undefined;
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [open, highlightIdx]);

  const filtered = useMemo(() => {
    const q = text.trim();
    if (!q || (value && q === formatSurah(value))) return surahList;
    const enQ = toEnglishDigits(q).toLowerCase();
    return surahList.filter(
      (s) =>
        String(s.number).includes(enQ) ||
        s.nameBn.toLowerCase().includes(q.toLowerCase()) ||
        s.nameAr.includes(q)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, value, size]);

  const pickSurah = (surahNum: number, triggerEnter = false) => {
    focusedRef.current = false;
    setText(formatSurah(surahNum));
    setOpen(false);
    setHighlightIdx(-1);
    onChange(surahNum);
    if (triggerEnter) onEnterCommit?.(surahNum);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setText(raw);
    setOpen(true);
    setHighlightIdx(-1);

    const shorthand = detectSurahAyahShorthand(raw);
    if (shorthand && onShorthandDetected) {
      if (shorthand.surah >= 1 && shorthand.surah <= 114) {
        onChange(shorthand.surah);
      }
      onShorthandDetected(shorthand);
      return;
    }

    const num = parseBanglaOrEnglishInt(raw);
    if (num !== null && num >= 1 && num <= 114) {
      onChange(num);
    } else if (!raw.trim()) {
      onChange(null);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        const cur = filtered.findIndex((s) => s.number === value);
        setHighlightIdx(cur >= 0 ? cur : 0);
      } else {
        setHighlightIdx((p) => (filtered.length === 0 ? -1 : Math.min(filtered.length - 1, p + 1)));
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightIdx(Math.max(0, filtered.length - 1));
      } else {
        setHighlightIdx((p) => (p <= 0 ? 0 : p - 1));
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setHighlightIdx(-1);
      setText(formatSurah(value));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const shorthand = detectSurahAyahShorthand(text);
      if (shorthand && onShorthandDetected) {
        setOpen(false);
        setHighlightIdx(-1);
        onShorthandDetected(shorthand);
        if (shorthand.surah >= 1 && shorthand.surah <= 114) {
          onEnterCommit?.(shorthand.surah);
        }
        return;
      }
      if (open && highlightIdx >= 0 && filtered[highlightIdx]) {
        pickSurah(filtered[highlightIdx].number, true);
        return;
      }
      const num = parseBanglaOrEnglishInt(text);
      if (num !== null && num >= 1 && num <= 114) {
        pickSurah(num, true);
        return;
      }
      if (filtered.length === 1) {
        pickSurah(filtered[0].number, true);
        return;
      }
      if (value) {
        setOpen(false);
        onEnterCommit?.(value);
      }
    }
  };

  const pad = size === 'sm' ? 'pl-2 pr-6 py-1.5 text-xs' : 'pl-3 pr-8 py-2.5 text-sm';

  return (
    <div ref={containerRef} className={`relative ${widthClass}`}>
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          aria-autocomplete="list"
          value={text}
          disabled={disabled}
          placeholder={placeholder}
          onChange={handleChange}
          onFocus={() => {
            focusedRef.current = true;
            if (!disabled) {
              setOpen(true);
              inputRef.current?.select();
            }
          }}
          onBlur={() => {
            focusedRef.current = false;
          }}
          onKeyDown={handleKeyDown}
          className={`w-full ${pad} bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100 disabled:text-slate-400`}
        />
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-label={`${ariaLabel} তালিকা খুলুন`}
          onMouseDown={(e) => {
            e.preventDefault();
            if (disabled) return;
            setOpen((prev) => !prev);
            inputRef.current?.focus();
          }}
          className="absolute right-1 inset-y-0 flex items-center px-1 text-slate-400 hover:text-teal-700 disabled:opacity-40"
        >
          <ChevronDown
            className={`${size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4'} transition-transform ${
              open ? 'rotate-180 text-teal-700' : ''
            }`}
          />
        </button>
      </div>

      {open && !disabled && (
        <ul
          ref={listRef}
          role="listbox"
          aria-label={ariaLabel}
          className="absolute z-40 mt-1 w-full min-w-[210px] max-h-60 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg py-1 text-xs"
        >
          {filtered.length === 0 ? (
            <li className="px-3 py-2 text-slate-400 text-center">কোনো সূরা পাওয়া যায়নি</li>
          ) : (
            filtered.map((s, idx) => {
              const isSelected = s.number === value;
              const isHighlighted = idx === highlightIdx;
              return (
                <li
                  key={s.number}
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pickSurah(s.number, false);
                  }}
                  onMouseEnter={() => setHighlightIdx(idx)}
                  className={`px-3 py-1.5 cursor-pointer flex items-center justify-between gap-2 tabular-nums ${
                    isHighlighted
                      ? 'bg-teal-100 text-teal-950 font-semibold'
                      : isSelected
                        ? 'bg-teal-50 text-teal-800 font-semibold'
                        : 'text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <span className="truncate">
                    {toBanglaDigits(s.number)}. {s.nameBn}
                  </span>
                  <span className="text-[10px] text-slate-500 whitespace-nowrap flex-shrink-0">
                    {toBanglaDigits(s.ayahCount)} আয়াত
                  </span>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
};

export default SurahQuickInput;
