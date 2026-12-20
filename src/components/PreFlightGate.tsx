import React, { useMemo } from 'react';
import {
  buildPreFlightPlan,
  DEFAULT_ELIGIBLE_RANGE,
  ExamCounts,
  lockPreFlightPlan,
  LockedExamPlan,
  PreFlightOptions,
} from '../lib/examPreFlightEngine';

interface PreFlightGateProps {
  counts: ExamCounts;
  options: PreFlightOptions;
  lockedPlan: LockedExamPlan | null;
  onChangeCounts: (next: ExamCounts) => void;
  onChangeOptions: (next: PreFlightOptions) => void;
  onLockPlan: (locked: LockedExamPlan) => void;
  onUnlockPlan: () => void;
}

const DIVISION_FIELDS: Array<{
  key: keyof ExamCounts;
  label: string;
  group: '১০ পারা' | '২০ পারা' | '৩০ পারা';
}> = [
  { key: 'p10_b1', label: '১–১০ পারা', group: '১০ পারা' },
  { key: 'p10_b2', label: '১১–২০ পারা', group: '১০ পারা' },
  { key: 'p10_b3', label: '২১–৩০ পারা (গাশিয়া পর্যন্ত)', group: '১০ পারা' },
  { key: 'p20_12', label: '১–২০ পারা', group: '২০ পারা' },
  { key: 'p20_23', label: '১১–৩০ পারা', group: '২০ পারা' },
  { key: 'p20_13', label: '১–১০ ও ২১–৩০ পারা', group: '২০ পারা' },
  { key: 'p30', label: 'পূর্ণ ৩০ পারা', group: '৩০ পারা' },
];

export const PreFlightGate: React.FC<PreFlightGateProps> = ({
  counts,
  options,
  lockedPlan,
  onChangeCounts,
  onChangeOptions,
  onLockPlan,
  onUnlockPlan,
}) => {
  const plan = useMemo(
    () => buildPreFlightPlan(counts, options, DEFAULT_ELIGIBLE_RANGE),
    [counts, options]
  );

  const isLockedAndCurrent =
    lockedPlan !== null && lockedPlan.signature === plan.signature;

  const handleCountInput = (key: keyof ExamCounts, raw: string) => {
    const val = Math.max(0, parseInt(raw || '0', 10) || 0);
    if (lockedPlan) onUnlockPlan();
    onChangeCounts({ ...counts, [key]: val });
  };

  const handleOptionInput = <K extends keyof PreFlightOptions>(
    key: K,
    value: PreFlightOptions[K]
  ) => {
    if (lockedPlan) onUnlockPlan();
    onChangeOptions({ ...options, [key]: value });
  };

  const handleAutoAdjust = () => {
    if (lockedPlan) onUnlockPlan();
    onChangeOptions({
      ...options,
      maxReuse: Math.max(options.maxReuse, plan.recommendedDivisor),
      targetBatches: Math.max(options.targetBatches, plan.recommendedDivisor),
    });
  };

  const handleEnableZeroRepeat = () => {
    if (lockedPlan) onUnlockPlan();
    onChangeOptions({
      ...options,
      maxReuse: 1,
      targetBatches: 1,
    });
  };

  const handleConfirmLock = () => {
    const locked = lockPreFlightPlan(plan);
    onLockPlan(locked);
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white/95 p-6 shadow-sm backdrop-blur">
      {/* হেডার */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            প্রি-ফ্লাইট নিয়ম ও কোটা কনফার্মেশন
          </h2>
          <p className="text-xs text-slate-500">
            সীমা: পেইজ ৪–৫৯৭ (সূরা আন-নাবা থেকে আল-গাশিয়া ৮৮:২৬ পর্যন্ত; মোট ৫৯৪ পেইজ)
          </p>
        </div>
        {isLockedAndCurrent ? (
          <span className="inline-flex items-center gap-2 rounded-full bg-[#0F5C7A] px-3.5 py-1.5 text-xs font-medium text-white">
            লক ও কনফার্ম করা হয়েছে
          </span>
        ) : (
          <span className="inline-flex items-center gap-2 rounded-full border border-slate-300 bg-slate-100 px-3.5 py-1.5 text-xs font-medium text-slate-700">
            কনফার্মেশনের অপেক্ষায়
          </span>
        )}
      </div>

      {/* ৭টি বিভাগের ইনপুট */}
      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {DIVISION_FIELDS.map((field) => (
          <label
            key={field.key}
            className="flex flex-col rounded-xl border border-slate-200 bg-slate-50/70 p-3"
          >
            <span className="text-[11px] font-medium text-[#0F5C7A]">
              {field.group}
            </span>
            <span className="mt-0.5 text-xs font-semibold text-slate-800">
              {field.label}
            </span>
            <input
              type="number"
              min={0}
              value={counts[field.key]}
              onChange={(e) => handleCountInput(field.key, e.target.value)}
              className="mt-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 focus:border-[#1E6DEB] focus:outline-none"
            />
          </label>
        ))}

        {/* মোট সারসংক্ষেপ কার্ড */}
        <div className="flex flex-col justify-between rounded-xl border border-teal-200 bg-teal-50/60 p-3">
          <span className="text-[11px] font-medium text-[#0F5C7A]">মোট হিসাব</span>
          <div className="mt-1">
            <div className="text-xl font-bold text-slate-900">
              {plan.totalPapers.toLocaleString('bn-BD')} জন
            </div>
            <div className="text-xs text-slate-600">
              মোট স্লট: {plan.totalSlots.toLocaleString('bn-BD')} | ন্যূনতম পুল:{' '}
              <strong className="text-[#0F5C7A]">
                {plan.totalMinPool.toLocaleString('bn-BD')}
              </strong>
            </div>
          </div>
        </div>
      </div>

      {/* কন্ট্রোল অপশন */}
      <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-4">
        <label className="flex flex-col text-xs font-medium text-slate-700">
          সর্বোচ্চ রিইউজ সীমা (R)
          <input
            type="number"
            min={1}
            max={10}
            value={options.maxReuse}
            onChange={(e) =>
              handleOptionInput('maxReuse', Math.max(1, parseInt(e.target.value || '1', 10)))
            }
            className="mt-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900"
          />
        </label>

        <label className="flex flex-col text-xs font-medium text-slate-700">
          পরীক্ষার ব্যাচ সংখ্যা (B)
          <input
            type="number"
            min={1}
            max={10}
            value={options.targetBatches}
            onChange={(e) =>
              handleOptionInput(
                'targetBatches',
                Math.max(1, parseInt(e.target.value || '1', 10))
              )
            }
            className="mt-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900"
          />
        </label>

        <label className="flex flex-col text-xs font-medium text-slate-700">
          পেইজপ্রতি সর্বোচ্চ সীমা
          <input
            type="number"
            min={1}
            max={12}
            value={options.maxPerPageLimit}
            onChange={(e) =>
              handleOptionInput(
                'maxPerPageLimit',
                Math.min(12, Math.max(1, parseInt(e.target.value || '6', 10)))
              )
            }
            className="mt-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900"
          />
        </label>

        <label className="flex items-center gap-2 self-end pb-1.5 text-xs font-medium text-slate-700">
          <input
            type="checkbox"
            checked={options.smartBalance20P}
            onChange={(e) => handleOptionInput('smartBalance20P', e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 accent-[#0F5C7A]"
          />
          ২০ পারা স্মার্ট লোড-ব্যালেন্সিং
        </label>
      </div>

      {/* সতর্কবার্তা ও পরামর্শ */}
      {plan.warnings.length > 0 && (
        <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ul className="list-disc space-y-1 pl-4">
              {plan.warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
            {plan.recommendedDivisor > plan.effectiveDivisor && (
              <button
                type="button"
                onClick={handleAutoAdjust}
                className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-800"
              >
                অটো-অ্যাডজাস্ট করুন (R={plan.recommendedDivisor}, B={plan.recommendedDivisor})
              </button>
            )}
          </div>
        </div>
      )}

      {plan.suggestions.length > 0 && (
        <div className="mt-3 rounded-xl border border-sky-200 bg-sky-50 p-3.5 text-xs text-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ul className="list-disc space-y-1 pl-4">
              {plan.suggestions.map((s, idx) => (
                <li key={idx}>{s}</li>
              ))}
            </ul>
            {plan.zeroRepeatFeasible && options.maxReuse > 1 && (
              <button
                type="button"
                onClick={handleEnableZeroRepeat}
                className="rounded-lg bg-[#1E6DEB] px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                জিরো-রিপিট চালু করুন
              </button>
            )}
          </div>
        </div>
      )}

      {/* ব্লকভিত্তিক অটো-ক্যালকুলেটেড টেবিল */}
      <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="bg-slate-100 text-slate-700">
            <tr>
              <th className="px-3.5 py-2.5 font-semibold">ব্লক</th>
              <th className="px-3.5 py-2.5 font-semibold">পেইজ</th>
              <th className="px-3.5 py-2.5 font-semibold">মোট স্লট</th>
              <th className="px-3.5 py-2.5 font-semibold">ন্যূনতম পুল</th>
              <th className="px-3.5 py-2.5 font-semibold">স্লট/পেইজ (নমনীয়)</th>
              <th className="px-3.5 py-2.5 font-semibold">১৫ লাইনের জোন</th>
              <th className="px-3.5 py-2.5 font-semibold">অবস্থা</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 bg-white">
            {plan.blocks.map((b) => (
              <tr key={b.id}>
                <td className="px-3.5 py-2.5">
                  <div className="font-semibold text-slate-900">{b.label}</div>
                  <div className="text-[11px] text-slate-500">{b.paraRange}</div>
                </td>
                <td className="px-3.5 py-2.5 text-slate-700">{b.pages}</td>
                <td className="px-3.5 py-2.5 font-medium text-slate-900">{b.slots}</td>
                <td className="px-3.5 py-2.5 font-semibold text-[#0F5C7A]">
                  {b.minPool} ({b.effectiveReuse}×)
                </td>
                <td className="px-3.5 py-2.5 text-slate-700">
                  {b.avgPerPage} → <strong>{b.slotMode}</strong> ({b.flexRange[0]}–{b.flexRange[1]})
                </td>
                <td className="px-3.5 py-2.5 text-[11px] text-slate-600">
                  {b.zones.length > 0
                    ? b.zones.map((z) => z.label.replace('লাইন ', '')).join(' | ')
                    : '—'}
                </td>
                <td className="px-3.5 py-2.5">
                  {b.status === 'OK' ? (
                    <span className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 text-[11px] font-medium text-[#0F5C7A]">
                      সঠিক
                    </span>
                  ) : (
                    <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-medium text-rose-700">
                      অতি-ঘনত্ব
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* কনফার্ম ও লক বাটন */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-500">
          স্ন্যাপশট আইডি: <code className="text-slate-700">{plan.signature}</code>
        </div>
        <div className="flex items-center gap-2">
          {isLockedAndCurrent ? (
            <button
              type="button"
              onClick={onUnlockPlan}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              আনলক করে পরিবর্তন করুন
            </button>
          ) : (
            <button
              type="button"
              disabled={!plan.canProceedWithoutAdjustment}
              onClick={handleConfirmLock}
              className="rounded-xl bg-[#0F5C7A] px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0c4b64] disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              নিয়ম কনফার্ম ও লক করুন
            </button>
          )}
        </div>
      </div>
    </section>
  );
};
