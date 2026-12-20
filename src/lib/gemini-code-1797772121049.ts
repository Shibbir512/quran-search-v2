export interface TrackedQuestionSlot {
  questionId: string;
  pageNo: number;
  startLine: number;
  zoneIndex: number;
  surahNo: number;
  startAyah: number;
  endAyah: number;
  isFirstAyahOnPage?: boolean;
}

export interface ActiveExamPaperRecord {
  id: string;
  batchNo: number;
  deletedAt?: string | null;
  questions: readonly [
    TrackedQuestionSlot,
    TrackedQuestionSlot,
    TrackedQuestionSlot
  ];
}

/**
 * ১ নং প্রশ্ন পৃষ্ঠার শুরু থেকে হয়েছে কি না যাচাই করে।
 * allowTopRegionFallback = true কেবল তখনই হবে যখন লাইন-১ এর সব স্লট পূর্ণ হয়ে যাবে।
 */
export function isValidQ1PageStart(
  slot: TrackedQuestionSlot,
  allowTopRegionFallback = false
): boolean {
  if (slot.startLine === 1 || slot.isFirstAyahOnPage) return true;
  if (allowTopRegionFallback && slot.startLine >= 1 && slot.startLine <= 5) {
    return true;
  }
  return false;
}

/**
 * কেবল সক্রিয় (non-deleted) প্রশ্নপত্রগুলো থেকে রিইউজ, স্লট, ব্যাচ ও পেয়ার-ওভারল্যাপ হিসাব করে।
 * ফলে যেকোনো প্রশ্ন বা সেট ডিলিট হলেই তার স্থান তাৎক্ষণিকভাবে পুনরায় ব্যবহারের জন্য মুক্ত হয়ে যায়।
 */
export function buildActiveUsageIndex(allPapers: ActiveExamPaperRecord[]) {
  const activePapers = allPapers.filter((p) => !p.deletedAt);

  const slotKey = (q: TrackedQuestionSlot) =>
    `${q.pageNo}:${q.startLine}:${q.surahNo}:${q.startAyah}-${q.endAyah}`;
  const pairKey = (a: string, b: string) => (a < b ? `${a}||${b}` : `${b}||${a}`);

  const usageCountBySlot = new Map<string, number>();
  const batchUsedSlots = new Map<number, Set<string>>();
  const activePairs = new Set<string>();

  for (const paper of activePapers) {
    const keys = paper.questions.map(slotKey);

    if (!batchUsedSlots.has(paper.batchNo)) {
      batchUsedSlots.set(paper.batchNo, new Set());
    }
    const batchSet = batchUsedSlots.get(paper.batchNo)!;

    for (const k of keys) {
      usageCountBySlot.set(k, (usageCountBySlot.get(k) ?? 0) + 1);
      batchSet.add(k);
    }

    activePairs.add(pairKey(keys[0], keys[1]));
    activePairs.add(pairKey(keys[0], keys[2]));
    activePairs.add(pairKey(keys[1], keys[2]));
  }

  return {
    activeCount: activePapers.length,
    usageCountBySlot,
    batchUsedSlots,
    activePairs,
    getSlotUsage: (q: TrackedQuestionSlot) =>
      usageCountBySlot.get(slotKey(q)) ?? 0,
    isSlotUsedInBatch: (batchNo: number, q: TrackedQuestionSlot) =>
      batchUsedSlots.get(batchNo)?.has(slotKey(q)) ?? false,
  };
}