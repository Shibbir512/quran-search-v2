export type BlockId = 'block_1' | 'block_2' | 'block_3';

export interface ExamCounts {
  p10_b1: number; // ১–১০ পারা
  p10_b2: number; // ১১–২০ পারা
  p10_b3: number; // ২১–৩০ পারা (গাশিয়া পর্যন্ত)
  p20_12: number; // ১–২০ পারা
  p20_23: number; // ১১–৩০ পারা
  p20_13: number; // ১–১০ ও ২১–৩০ পারা
  p30: number;    // পূর্ণ ৩০ পারা
}

export interface EligibleRangeConfig {
  mushafEdition: 'indopak_15_line_610' | 'indopak_15_line_611';
  startPage: number;
  endPageStrict: number;
  startSurahMin: number;
  endSurahMax: number;
  endAyahMax: number;
  excludedSurahs: number[];
  blockPages: [number, number, number]; // [1-10, 11-20, 21-30*]
  linesPerPage: number;
}

export interface PreFlightOptions {
  questionsPerPaper: number;
  maxReuse: number;
  targetBatches: number;
  maxPerPageLimit: number;
  smartBalance20P: boolean;
}

export interface LineZone {
  id: string;
  label: string;
  startLine: number;
  endLine: number;
}

export interface BlockPlan {
  id: BlockId;
  label: string;
  paraRange: string;
  pages: number;
  slots: number;
  minPool: number;
  avgPerPage: number;
  slotMode: number;
  flexRange: [number, number];
  zones: LineZone[];
  effectiveReuse: number;
  maxDisjointPerBatch: number;
  status: 'OK' | 'HIGH_DENSITY_WARNING';
}

export interface PairSplitRecipe {
  firstBlock: BlockId;
  secondBlock: BlockId;
  totalPapers: number;
  twoFirstOneSecond: number; // এই কয়টি প্রশ্নপত্রে ১ম ব্লক থেকে ২টি, ২য় ব্লক থেকে ১টি
  oneFirstTwoSecond: number; // এই কয়টি প্রশ্নপত্রে ১ম ব্লক থেকে ১টি, ২য় ব্লক থেকে ২টি
}

export interface PreFlightPlan {
  counts: ExamCounts;
  options: PreFlightOptions;
  eligibleRange: EligibleRangeConfig;
  totalPapers: number;
  totalSlots: number;
  totalMinPool: number;
  effectiveDivisor: number;
  recommendedDivisor: number;
  blocks: [BlockPlan, BlockPlan, BlockPlan];
  twentyParaRecipes: {
    p20_12: PairSplitRecipe;
    p20_23: PairSplitRecipe;
    p20_13: PairSplitRecipe;
  };
  zeroRepeatFeasible: boolean;
  zeroRepeatMaxPerPage: number;
  canProceedWithoutAdjustment: boolean;
  warnings: string[];
  suggestions: string[];
  signature: string;
}

export interface LockedExamPlan extends PreFlightPlan {
  lockedAt: string;
  lockedBy: string;
}

export const DEFAULT_ELIGIBLE_RANGE: EligibleRangeConfig = {
  mushafEdition: 'indopak_15_line_610',
  startPage: 4,
  endPageStrict: 597,
  startSurahMin: 2,
  endSurahMax: 88,
  endAyahMax: 26,
  excludedSurahs: [
    1, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104,
    105, 106, 107, 108, 109, 110, 111, 112, 113, 114,
  ],
  blockPages: [198, 200, 196],
  linesPerPage: 15,
};

export const DEFAULT_PREFLIGHT_OPTIONS: PreFlightOptions = {
  questionsPerPaper: 3,
  maxReuse: 3,
  targetBatches: 3,
  maxPerPageLimit: 6,
  smartBalance20P: true,
};

const BLOCK_META: ReadonlyArray<{ id: BlockId; label: string; paraRange: string }> = [
  { id: 'block_1', label: 'প্রথম ১০ পারা', paraRange: '১–১০ (পেইজ ৪–২০১)' },
  { id: 'block_2', label: 'মাঝের ১০ পারা', paraRange: '১১–২০ (পেইজ ২০২–৪০১)' },
  { id: 'block_3', label: 'শেষ ১০ পারা*', paraRange: '২১–৩০ (গাশিয়া পর্যন্ত, ৪০২–৫৯৭)' },
];

function sanitizeInt(value: number, min = 0): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.floor(value));
}

export function sanitizeCounts(raw: ExamCounts): ExamCounts {
  return {
    p10_b1: sanitizeInt(raw.p10_b1, 0),
    p10_b2: sanitizeInt(raw.p10_b2, 0),
    p10_b3: sanitizeInt(raw.p10_b3, 0),
    p20_12: sanitizeInt(raw.p20_12, 0),
    p20_23: sanitizeInt(raw.p20_23, 0),
    p20_13: sanitizeInt(raw.p20_13, 0),
    p30: sanitizeInt(raw.p30, 0),
  };
}

export function sanitizeOptions(raw?: Partial<PreFlightOptions>): PreFlightOptions {
  const merged = { ...DEFAULT_PREFLIGHT_OPTIONS, ...raw };
  return {
    questionsPerPaper: sanitizeInt(merged.questionsPerPaper, 1),
    maxReuse: sanitizeInt(merged.maxReuse, 1),
    targetBatches: sanitizeInt(merged.targetBatches, 1),
    maxPerPageLimit: Math.min(15, sanitizeInt(merged.maxPerPageLimit, 1)),
    smartBalance20P: Boolean(merged.smartBalance20P),
  };
}

export function buildDynamicZones(slotCount: number, linesPerPage = 15): LineZone[] {
  const k = Math.min(linesPerPage, Math.max(1, Math.floor(slotCount)));
  return Array.from({ length: k }, (_, z) => {
    const startLine = Math.floor((z * linesPerPage) / k) + 1;
    const endLine = Math.floor(((z + 1) * linesPerPage) / k);
    return {
      id: `Z${z + 1}_OF_${k}`,
      label: `লাইন ${startLine}–${endLine}`,
      startLine,
      endLine,
    };
  });
}

function stableHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function computePlanSignature(
  counts: ExamCounts,
  options: PreFlightOptions,
  eligibleRange: EligibleRangeConfig
): string {
  const payload = JSON.stringify({
    c: sanitizeCounts(counts),
    o: sanitizeOptions(options),
    r: {
      e: eligibleRange.mushafEdition,
      sp: eligibleRange.startPage,
      ep: eligibleRange.endPageStrict,
      es: eligibleRange.endSurahMax,
      ea: eligibleRange.endAyahMax,
      bp: eligibleRange.blockPages,
      lp: eligibleRange.linesPerPage,
    },
  });
  return `plan_${stableHash(payload)}`;
}

export function buildPreFlightPlan(
  rawCounts: ExamCounts,
  rawOptions?: Partial<PreFlightOptions>,
  eligibleRange: EligibleRangeConfig = DEFAULT_ELIGIBLE_RANGE
): PreFlightPlan {
  const counts = sanitizeCounts(rawCounts);
  const options = sanitizeOptions(rawOptions);
  const pages = eligibleRange.blockPages;
  const qpp = options.questionsPerPaper;

  // ৩০ পারা থেকে প্রতি ব্লকে সমান (qpp = 3 হলে ১টি করে) এবং ১০ পারা থেকে প্রতি জনে qpp টি
  const perBlockFrom30 = qpp / 3;
  const alloc: [number, number, number] = [
    counts.p10_b1 * qpp + counts.p30 * perBlockFrom30,
    counts.p10_b2 * qpp + counts.p30 * perBlockFrom30,
    counts.p10_b3 * qpp + counts.p30 * perBlockFrom30,
  ];

  // ২০ পারার প্রশ্নপত্রগুলোর (২+১ বনাম ১+২) নির্ভুল রেসিপি নির্ণয়
  const allocatePair = (
    totalPapers: number,
    idxA: 0 | 1 | 2,
    idxB: 0 | 1 | 2
  ): PairSplitRecipe => {
    let twoFirstOneSecond = 0;
    let oneFirstTwoSecond = 0;
    const heavy = Math.ceil(qpp / 2);
    const light = qpp - heavy;

    for (let t = 0; t < totalPapers; t++) {
      let giveHeavyToA: boolean;
      if (options.smartBalance20P) {
        const loadA = pages[idxA] > 0 ? alloc[idxA] / pages[idxA] : Infinity;
        const loadB = pages[idxB] > 0 ? alloc[idxB] / pages[idxB] : Infinity;
        giveHeavyToA = loadA <= loadB;
      } else {
        giveHeavyToA = t % 2 === 0;
      }

      if (giveHeavyToA) {
        alloc[idxA] += heavy;
        alloc[idxB] += light;
        twoFirstOneSecond += 1;
      } else {
        alloc[idxB] += heavy;
        alloc[idxA] += light;
        oneFirstTwoSecond += 1;
      }
    }

    return {
      firstBlock: BLOCK_META[idxA].id,
      secondBlock: BLOCK_META[idxB].id,
      totalPapers,
      twoFirstOneSecond,
      oneFirstTwoSecond,
    };
  };

  const twentyParaRecipes = {
    p20_12: allocatePair(counts.p20_12, 0, 1),
    p20_23: allocatePair(counts.p20_23, 1, 2),
    p20_13: allocatePair(counts.p20_13, 0, 2),
  };

  const totalPapers =
    counts.p10_b1 +
    counts.p10_b2 +
    counts.p10_b3 +
    counts.p20_12 +
    counts.p20_23 +
    counts.p20_13 +
    counts.p30;
  const totalSlots = totalPapers * qpp;
  const effectiveDivisor = Math.min(options.maxReuse, options.targetBatches);

  const warnings: string[] = [];
  const suggestions: string[] = [];
  let recommendedDivisor = effectiveDivisor;

  if (totalPapers === 0) {
    warnings.push('অন্তত ১ জন পরীক্ষার্থীর সংখ্যা দিন, নতুবা প্ল্যান লক করা যাবে না।');
  }

  const blocks = [0, 1, 2].map((i) => {
    const meta = BLOCK_META[i];
    const blockPages = Math.max(1, pages[i]);
    const slots = Math.ceil(alloc[i]);
    const minPool = slots === 0 ? 0 : Math.ceil(slots / effectiveDivisor);
    const avgPerPage = Number((minPool / blockPages).toFixed(2));
    const slotMode = minPool === 0 ? 0 : Math.max(1, Math.ceil(avgPerPage));
    const isHigh = avgPerPage > options.maxPerPageLimit;

    if (isHigh) {
      const needed = Math.ceil(slots / (blockPages * options.maxPerPageLimit));
      if (needed > recommendedDivisor) recommendedDivisor = needed;
      warnings.push(
        `${meta.label}: পেইজপ্রতি ${avgPerPage} প্রশ্ন (নিরাপদ সীমা ${options.maxPerPageLimit})। সর্বোচ্চ রিইউজ ও ব্যাচ সংখ্যা কমপক্ষে ${needed} করুন।`
      );
    }

    const cappedSlot = Math.min(Math.max(slotMode, 1), options.maxPerPageLimit);
    const flexMin = slotMode === 0 ? 0 : Math.max(1, cappedSlot - 1);
    const flexMax = slotMode === 0 ? 0 : Math.min(options.maxPerPageLimit, cappedSlot + 1);

    return {
      id: meta.id,
      label: meta.label,
      paraRange: meta.paraRange,
      pages: blockPages,
      slots,
      minPool,
      avgPerPage,
      slotMode,
      flexRange: [flexMin, flexMax] as [number, number],
      zones: slotMode === 0 ? [] : buildDynamicZones(cappedSlot, eligibleRange.linesPerPage),
      effectiveReuse: minPool > 0 ? Number((slots / minPool).toFixed(2)) : 0,
      maxDisjointPerBatch: Math.floor(minPool / qpp),
      status: isHigh ? 'HIGH_DENSITY_WARNING' : 'OK',
    };
  }) as [BlockPlan, BlockPlan, BlockPlan];

  const zeroRepeatMaxPerPage = Number(
    Math.max(...alloc.map((s, i) => s / Math.max(1, pages[i]))).toFixed(2)
  );
  const zeroRepeatFeasible = totalPapers > 0 && zeroRepeatMaxPerPage <= 4;

  if (zeroRepeatFeasible && options.maxReuse > 1) {
    suggestions.push(
      `পরীক্ষার্থী কম হওয়ায় জিরো-রিপিট (maxReuse = 1) সম্ভব — এতে সর্বোচ্চ ${Math.ceil(zeroRepeatMaxPerPage)}টি প্রশ্ন/পেইজ লাগবে।`
    );
  }

  if (options.maxReuse !== options.targetBatches && totalPapers > 0) {
    suggestions.push(
      `একই ব্যাচে জিরো-রিপিট ও সর্বোচ্চ রিইউজ দুটোই মানতে কার্যকর ভাগফল min(${options.maxReuse}, ${options.targetBatches}) = ${effectiveDivisor} ধরা হয়েছে।`
    );
  }

  return {
    counts,
    options,
    eligibleRange,
    totalPapers,
    totalSlots,
    totalMinPool: blocks.reduce((acc, b) => acc + b.minPool, 0),
    effectiveDivisor,
    recommendedDivisor,
    blocks,
    twentyParaRecipes,
    zeroRepeatFeasible,
    zeroRepeatMaxPerPage,
    canProceedWithoutAdjustment: totalPapers > 0 && warnings.length === 0,
    warnings,
    suggestions,
    signature: computePlanSignature(counts, options, eligibleRange),
  };
}

export function lockPreFlightPlan(
  plan: PreFlightPlan,
  lockedBy = 'Examiner'
): LockedExamPlan {
  if (plan.totalPapers <= 0) {
    throw new Error('মোট পরীক্ষার্থী ০ হওয়ায় প্ল্যান লক করা যাবে না।');
  }
  if (!plan.canProceedWithoutAdjustment) {
    throw new Error(
      'উচ্চ-ঘনত্বের সতর্কবার্তা রয়েছে। আগে ব্যাচ/রিইউজ সংখ্যা অ্যাডজাস্ট করুন।'
    );
  }
  return {
    ...plan,
    lockedAt: new Date().toISOString(),
    lockedBy,
  };
}

/**
 * জেনারেটর শুরুর ঠিক আগে কল করতে হবে।
 * কোনো সংখ্যা বদলে গেলে বা প্ল্যান লক না থাকলে জেনারেশন আটকে দেবে।
 */
export function assertPlanIsLockedAndValid(
  lockedPlan: LockedExamPlan | null,
  currentCounts: ExamCounts,
  currentOptions?: Partial<PreFlightOptions>,
  eligibleRange: EligibleRangeConfig = DEFAULT_ELIGIBLE_RANGE
): asserts lockedPlan is LockedExamPlan {
  if (!lockedPlan || !lockedPlan.lockedAt) {
    throw new Error(
      'PREFLIGHT_NOT_LOCKED: প্রশ্ন তৈরি শুরুর আগে প্রি-ফ্লাইট প্ল্যান কনফার্ম ও লক করতে হবে।'
    );
  }
  const currentSig = computePlanSignature(
    currentCounts,
    sanitizeOptions(currentOptions),
    eligibleRange
  );
  if (lockedPlan.signature !== currentSig) {
    throw new Error(
      'PREFLIGHT_STALE: লক করার পর পরীক্ষার্থীর সংখ্যা বা সেটিংস বদলেছে। পুনরায় কনফার্ম ও লক করুন।'
    );
  }
}
