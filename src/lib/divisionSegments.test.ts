import { describe, expect, it } from 'vitest';
import { DEFAULT_ELIGIBLE_RANGE } from './examPreFlightEngine';
import {
  assertPaperFollowsThreeThirdsAndOrder,
  buildAllDivisionSegments,
} from './divisionSegments';

describe('divisionSegments (Policy v2.1 Three-Thirds & Sequential Order)', () => {
  const segments = buildAllDivisionSegments(DEFAULT_ELIGIBLE_RANGE);

  it('(a) partitions 10-Para divisions into exact sequential thirds', () => {
    expect(segments.p10_b1.q1Ranges).toEqual([[4, 69]]);
    expect(segments.p10_b1.q2Ranges).toEqual([[70, 135]]);
    expect(segments.p10_b1.q3Ranges).toEqual([[136, 201]]);

    expect(segments.p10_b2.q1Ranges).toEqual([[202, 268]]);
    expect(segments.p10_b2.q2Ranges).toEqual([[269, 335]]);
    expect(segments.p10_b2.q3Ranges).toEqual([[336, 401]]);

    expect(segments.p10_b3.q1Ranges).toEqual([[402, 467]]);
    expect(segments.p10_b3.q2Ranges).toEqual([[468, 532]]);
    expect(segments.p10_b3.q3Ranges).toEqual([[533, 597]]);

    expect(() =>
      assertPaperFollowsThreeThirdsAndOrder('p10_b1', [10, 95, 180], segments)
    ).not.toThrow();
  });

  it('(b) partitions 20-Para divisions including split middle third for p20_13 and full p30', () => {
    expect(segments.p20_12.q1Ranges).toEqual([[4, 136]]);
    expect(segments.p20_12.q2Ranges).toEqual([[137, 269]]);
    expect(segments.p20_12.q3Ranges).toEqual([[270, 401]]);

    expect(segments.p20_23.q1Ranges).toEqual([[202, 333]]);
    expect(segments.p20_23.q2Ranges).toEqual([[334, 465]]);
    expect(segments.p20_23.q3Ranges).toEqual([[466, 597]]);

    // Split middle third across block_1 (136-201) and block_3 (402-466)
    expect(segments.p20_13.q1Ranges).toEqual([[4, 135]]);
    expect(segments.p20_13.q2Ranges).toEqual([
      [136, 201],
      [402, 466],
    ]);
    expect(segments.p20_13.q3Ranges).toEqual([[467, 597]]);

    // Both halves of p20_13 middle third pass validation (2:1 and 1:2 recipes)
    expect(() =>
      assertPaperFollowsThreeThirdsAndOrder('p20_13', [50, 160, 500], segments)
    ).not.toThrow();
    expect(() =>
      assertPaperFollowsThreeThirdsAndOrder('p20_13', [50, 430, 500], segments)
    ).not.toThrow();

    // 30-Para full blocks
    expect(segments.p30.q1Ranges).toEqual([[4, 201]]);
    expect(segments.p30.q2Ranges).toEqual([[202, 401]]);
    expect(segments.p30.q3Ranges).toEqual([[402, 597]]);
  });

  it('(c) rejects out-of-order papers, wrong-segment pages, and boundary-adjacent pages (69 & 70)', () => {
    // Out of order (Q1 > Q2)
    expect(() =>
      assertPaperFollowsThreeThirdsAndOrder('p10_b1', [90, 50, 180], segments)
    ).toThrow(/SEGMENT_MISMATCH_Q1|ORDER_VIOLATION/);

    // Valid segments individually, but boundary-adjacent (69 and 70 -> gap 1 < 2)
    expect(() =>
      assertPaperFollowsThreeThirdsAndOrder('p10_b1', [69, 70, 150], segments)
    ).toThrow(/ADJACENT_PAGE_VIOLATION/);

    // Boundary-adjacent between Q2 and Q3 (135 and 136 -> gap 1 < 2)
    expect(() =>
      assertPaperFollowsThreeThirdsAndOrder('p10_b1', [20, 135, 136], segments)
    ).toThrow(/ADJACENT_PAGE_VIOLATION/);

    // Out-of-order gap inside p20_13 (Q2 in gap between block_1 & block_3 -> page 250)
    expect(() =>
      assertPaperFollowsThreeThirdsAndOrder('p20_13', [50, 250, 500], segments)
    ).toThrow(/SEGMENT_MISMATCH_Q2/);

    // Q3 before Q2 inside p30
    expect(() =>
      assertPaperFollowsThreeThirdsAndOrder('p30', [50, 450, 300], segments)
    ).toThrow(/SEGMENT_MISMATCH_Q2|ORDER_VIOLATION/);
  });
});
