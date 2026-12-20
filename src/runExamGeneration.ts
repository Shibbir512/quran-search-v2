import {
  assertPlanIsLockedAndValid,
  ExamCounts,
  LockedExamPlan,
  PreFlightOptions,
} from './lib/examPreFlightEngine';

export async function runExamGeneration(
  lockedPlan: LockedExamPlan | null,
  currentCounts: ExamCounts,
  currentOptions: PreFlightOptions
) {
  // লক করা না থাকলে বা সংখ্যা বদলে গেলে এখানেই থেমে যাবে
  assertPlanIsLockedAndValid(lockedPlan, currentCounts, currentOptions);

  // এখান থেকে lockedPlan.blocks ও lockedPlan.twentyParaRecipes ধরে জেনারেশন চলবে
  const [block1, block2, block3] = lockedPlan.blocks;
  console.log('Locked targets:', block1.minPool, block2.minPool, block3.minPool);
}