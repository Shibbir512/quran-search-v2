import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { parseBanglaOrEnglishInt, toBanglaDigits, toEnglishDigits } from '../utils/surahData';

export interface NumericComboOption {
  value: number;
  label: string;
  sublabel?: string;
}

interface NumericComboInputProps {
  /** Committed numeric value (`null` when unselected/empty) */
  value: number | null;
  /** Valid range lower bound (inclusive) */
  min: number;
  /** Valid range upper bound (inclusive) */
  max: number;
  /** Dropdown options list */
  options: NumericComboOption[];
  /** Called whenever a valid numeric value is typed or picked */
  onChange: (value: number | null) => void;
  /** Called when user presses Enter on a valid value (either typed or highlighted) */
  onEnterCommit?: (value: number) => void;
  placeholder?: string;
  ariaLabel: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  widthClass?: string;
  /** Optional prefix shown inside the input tooltip/hint */
  rangeHintPrefix?: string;
  /** Use Bengali digits inside the text input when displaying a committed value */
  displayBanglaDigits?: boolean;
}

/**
 * Keyboard-friendly dual input (direct type + scrollable dropdown) accepting both
 * English (`0-9`) and Bengali (`০-৯`) numerals without browser `<datalist>` quirks.
 */
export const NumericComboInput: React.FC<NumericComboInputProps> = ({
  value,
  min,
  max,
  options,
  onChange,
  onEnterCommit,
  placeholder = '',
  ariaLabel,
  disabled = false,
  size = 'md',
  widthClass = 'w-full',
  rangeHintPrefix = '',
  displayBanglaDigits = false,
}) => {
  const formatVal = (v: number | null) =>
    v === null ? '' : displayBanglaDigits ? toBanglaDigits(v) : String(v);

  const [text, setText] = useState<string>(() => formatVal(value));
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState<number>(-1);
  const [invalidHint, setInvalidHint] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const isFocusedRef = useRef(false);

  // Sync display text when external value changes (e.g. Surah jump / Prev / Next)
  useEffect(() => {
    if (!isFocusedRef.current) {
      setText(formatVal(value));
      setInvalidHint(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, displayBanglaDigits]);

  // Close dropdown on outside click
  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setHighlightIdx(-1);
        isFocusedRef.current = false;
        setText(formatVal(value));
        setInvalidHint(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, value, displayBanglaDigits]);

  // Keep highlighted option visible when navigating via keyboard
  useEffect(() => {
    if (!open || highlightIdx < 0 || !listRef.current) return;
    const el = listRef.current.children[highlightIdx] as HTMLElement | undefined;
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [open, highlightIdx]);

  const filteredOptions = useMemo(() => {
    const trimmed = text.trim();
    if (!trimmed) return options;
    const enQuery = toEnglishDigits(trimmed);
    const exactMatch = options.some((o) => String(o.value) === enQuery);
    // When input already equals a valid number, show all options so user can pick another quickly,
    // while highlighting the exact match below.
    if (exactMatch && open && highlightIdx < 0) {
      return options;
    }
    return options.filter(
      (o) =>
        String(o.value).includes(enQuery) ||
        o.label.toLowerCase().includes(trimmed.toLowerCase()) ||
        (o.sublabel ? o.sublabel.toLowerCase().includes(trimmed.toLowerCase()) : false)
    );
  }, [options, text, open, highlightIdx]);

  const validateRaw = (raw: string): { parsed: number | null; outOfRange: boolean } => {
    if (!raw.trim()) return { parsed: null, outOfRange: false };
    const parsed = parseBanglaOrEnglishInt(raw);
    if (parsed === null) return { parsed: null, outOfRange: true };
    if (parsed < min || parsed > max) return { parsed, outOfRange: true };
    return { parsed, outOfRange: false };
  };

  const makeHint = () =>
    `${rangeHintPrefix ? `${rangeHintPrefix}: ` : ''}${toBanglaDigits(min)}–${toBanglaDigits(max)} এর মধ্যে লিখুন`;

  const commitOption = (opt: NumericComboOption, triggerEnter = false) => {
    setText(formatVal(opt.value));
    setInvalidHint(null);
    setOpen(false);
    setHighlightIdx(-1);
    onChange(opt.value);
    if (triggerEnter && onEnterCommit) onEnterCommit(opt.value);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    setText(next);
    setOpen(true);
    setHighlightIdx(-1);

    if (!next.trim()) {
      setInvalidHint(null);
      onChange(null);
      return;
    }

    const { parsed, outOfRange } = validateRaw(next);
    if (outOfRange) {
      setInvalidHint(makeHint());
      onChange(null);
    } else {
      setInvalidHint(null);
      onChange(parsed);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        const curIdx = filteredOptions.findIndex((o) => o.value === value);
        setHighlightIdx(curIdx >= 0 ? curIdx : 0);
        return;
      }
      setHighlightIdx((prev) =>
        filteredOptions.length === 0 ? -1 : Math.min(filteredOptions.length - 1, prev + 1)
      );
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightIdx(Math.max(0, filteredOptions.length - 1));
        return;
      }
      setHighlightIdx((prev) => (prev <= 0 ? 0 : prev - 1));
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setHighlightIdx(-1);
      setText(formatVal(value));
      setInvalidHint(null);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (open && highlightIdx >= 0 && filteredOptions[highlightIdx]) {
        commitOption(filteredOptions[highlightIdx], true);
        return;
      }
      const { parsed, outOfRange } = validateRaw(text);
      if (parsed !== null && !outOfRange) {
        setOpen(false);
        setHighlightIdx(-1);
        setInvalidHint(null);
        setText(formatVal(parsed));
        onChange(parsed);
        onEnterCommit?.(parsed);
      } else if (text.trim()) {
        setInvalidHint(makeHint());
      }
    }
  };

  const handleFocus = () => {
    isFocusedRef.current = true;
    if (!disabled) setOpen(true);
  };

  const handleBlur = () => {
    isFocusedRef.current = false;
    // Allow click on dropdown option before collapsing hint/text
    window.setTimeout(() => {
      if (containerRef.current && containerRef.current.contains(document.activeElement)) return;
      if (!text.trim()) {
        setInvalidHint(null);
        return;
      }
      const { parsed, outOfRange } = validateRaw(text);
      if (outOfRange || parsed === null) {
        setInvalidHint(makeHint());
      }
    }, 120);
  };

  const inputPad = size === 'sm' ? 'pl-2 pr-6 py-1.5 text-xs' : 'pl-3 pr-8 py-2.5 text-sm';

  return (
    <div ref={containerRef} className={`relative ${widthClass}`}>
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          type="text"
          inputMode="numeric"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          aria-autocomplete="list"
          value={text}
          disabled={disabled}
          placeholder={placeholder}
          onChange={handleInputChange}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          className={`w-full ${inputPad} bg-white border rounded-lg text-slate-900 tabular-nums focus:outline-none focus:ring-2 transition-colors disabled:bg-slate-100 disabled:text-slate-400 ${
            invalidHint
              ? 'border-red-400 focus:ring-red-400/50'
              : 'border-slate-300 focus:ring-teal-600'
          }`}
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

      {invalidHint && (
        <p className="mt-1 text-[10px] font-medium text-red-600 leading-tight">{invalidHint}</p>
      )}

      {open && !disabled && (
        <ul
          ref={listRef}
          role="listbox"
          aria-label={ariaLabel}
          className="absolute z-40 mt-1 w-full min-w-[140px] max-h-56 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg py-1 text-xs"
        >
          {filteredOptions.length === 0 ? (
            <li className="px-3 py-2 text-slate-400 text-center">কোনো মিল পাওয়া যায়নি</li>
          ) : (
            filteredOptions.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === highlightIdx;
              return (
                <li
                  key={opt.value}
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commitOption(opt, false);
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
                  <span className="truncate">{opt.label}</span>
                  {opt.sublabel && (
                    <span className="text-[10px] text-slate-500 whitespace-nowrap flex-shrink-0">
                      {opt.sublabel}
                    </span>
                  )}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
};

export default NumericComboInput;
