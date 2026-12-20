import { describe, expect, it } from 'vitest';
import {
  assertPlanIsLockedAndValid,
  buildPreFlightPlan,
  DEFAULT_ELIGIBLE_RANGE,
  DEFAULT_PREFLIGHT_OPTIONS,
  lockPreFlightPlan,
  type ExamCounts,
  type PreFlightOptions,
} from './examPreFlightEngine';

const ZERO_COUNTS: ExamCounts = {
  p10_b1: 0,
  p10_b2: 0,
  p10_b3: 0,
  p20_12: 0,
  p20_23: 0,
  p20_13: 0,
  p30: 0,
};

describe('examPreFlightEngine (Policy v2.0)', () => {
  it('(a) blocks locking and generation when total students is 0', () => {
    const plan = buildPreFlightPlan(ZERO_COUNTS, DEFAULT_PREFLIGHT_OPTIONS, DEFAULT_ELIGIBLE_RANGE);

    expect(plan.totalPapers).toBe(0);
    expect(plan.totalSlots).toBe(0);
    expect(plan.totalMinPool).toBe(0);
    expect(plan.canProceedWithoutAdjustment).toBe(false);
    expect(plan.warnings.length).toBeGreaterThan(0);

    expect(() => lockPreFlightPlan(plan)).toThrow();
    expect(() =>
      assertPlanIsLockedAndValid(null, ZERO_COUNTS, DEFAULT_PREFLIGHT_OPTIONS)
    ).toThrow(/PREFLIGHT_NOT_LOCKED/);
  });

  it('(b) approves 2315 students with heavy outer blocks as OK with 5/3/5 dynamic zones', () => {
    const counts: ExamCounts = {
      ...ZERO_COUNTS,
      p10_b1: 900,
      p10_b2: 500,
      p10_b3: 915,
    };
    const options: PreFlightOptions = {
      ...DEFAULT_PREFLIGHT_OPTIONS,
      maxReuse: 3,
      targetBatches: 3,
      maxPerPageLimit: 6,
    };

    const plan = buildPreFlightPlan(counts, options, DEFAULT_ELIGIBLE_RANGE);
    const [b1, b2, b3] = plan.blocks;

    expect(plan.totalPapers).toBe(2315);
    expect(plan.canProceedWithoutAdjustment).toBe(true);
    expect(plan.warnings).toHaveLength(0);

    expect(b1.status).toBe('OK');
    expect(b2.status).toBe('OK');
    expect(b3.status).toBe('OK');

    expect(b1.slotMode).toBe(5);
    expect(b2.slotMode).toBe(3);
    expect(b3.slotMode).toBe(5);

    expect(b1.zones).toHaveLength(5);
    expect(b2.zones).toHaveLength(3);
    expect(b3.zones).toHaveLength(5);

    const locked = lockPreFlightPlan(plan);
    expect(() => assertPlanIsLockedAndValid(locked, counts, options)).not.toThrow();
  });

  it('(c) flags HIGH_DENSITY_WARNING for 3500 students at R=3 with heavy outer blocks', () => {
    const counts: ExamCounts = {
      ...ZERO_COUNTS,
      p10_b1: 1300,
      p10_b2: 900,
      p10_b3: 1300,
    };
    const options: PreFlightOptions = {
      ...DEFAULT_PREFLIGHT_OPTIONS,
      maxReuse: 3,
      targetBatches: 3,
      maxPerPageLimit: 6,
    };

    const plan = buildPreFlightPlan(counts, options, DEFAULT_ELIGIBLE_RANGE);
    const [b1, b2, b3] = plan.blocks;

    expect(plan.totalPapers).toBe(3500);
    expect(b1.status).toBe('HIGH_DENSITY_WARNING');
    expect(b2.status).toBe('OK');
    expect(b3.status).toBe('HIGH_DENSITY_WARNING');
    expect(plan.canProceedWithoutAdjustment).toBe(false);
    expect(plan.warnings.length).toBeGreaterThan(0);
    expect(plan.recommendedDivisor).toBeGreaterThan(plan.effectiveDivisor);
    expect(() => lockPreFlightPlan(plan)).toThrow();
  });

  it('(d) throws PREFLIGHT_STALE whenever any division count changes after locking', () => {
    const counts: ExamCounts = {
      p10_b1: 100,
      p10_b2: 100,
      p10_b3: 100,
      p20_12: 50,
      p20_23: 50,
      p20_13: 50,
      p30: 150,
    };
    const options: PreFlightOptions = {
      ...DEFAULT_PREFLIGHT_OPTIONS,
      maxReuse: 3,
      targetBatches: 3,
      maxPerPageLimit: 6,
    };

    const locked = lockPreFlightPlan(
      buildPreFlightPlan(counts, options, DEFAULT_ELIGIBLE_RANGE)
    );
    expect(() => assertPlanIsLockedAndValid(locked, counts, options)).not.toThrow();

    const keys: Array<keyof ExamCounts> = [
      'p10_b1',
      'p10_b2',
      'p10_b3',
      'p20_12',
      'p20_23',
      'p20_13',
      'p30',
    ];

    for (const key of keys) {
      const mutated: ExamCounts = { ...counts, [key]: counts[key] + 1 };
      expect(() => assertPlanIsLockedAndValid(locked, mutated, options)).toThrow(
        /PREFLIGHT_STALE/
      );
    }
  });
});
