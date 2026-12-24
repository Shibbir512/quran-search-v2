import { describe, expect, it } from 'vitest';
import {
  tajweed1Questions,
  tajweed2Questions,
  masala1Questions,
  masala2Questions,
  tajweedQuestions,
  duaMasalaQuestions,
} from '../../utils/questionData';

describe('Tajweed 1/2 & Masala 1/2 Question Banks', () => {
  it('contains exact question counts extracted from the DOCX and removes old default questions', () => {
    expect(tajweed1Questions).toHaveLength(23);
    expect(tajweed2Questions).toHaveLength(25);
    expect(masala1Questions).toHaveLength(12);
    expect(masala2Questions).toHaveLength(12);

    expect(tajweedQuestions).toHaveLength(48);
    expect(duaMasalaQuestions).toHaveLength(24);

    // Ensure old IDs (t1..t8, dm1..dm8) are completely replaced
    const allIds = new Set([
      ...tajweedQuestions.map((q) => q.id),
      ...duaMasalaQuestions.map((q) => q.id),
    ]);
    expect(allIds.has('t1')).toBe(false);
    expect(allIds.has('t8')).toBe(false);
    expect(allIds.has('dm1')).toBe(false);
    expect(allIds.has('dm8')).toBe(false);

    // Ensure slot tags match
    expect(tajweed1Questions.every((q) => q.group === 'tajweed1')).toBe(true);
    expect(tajweed2Questions.every((q) => q.group === 'tajweed2')).toBe(true);
    expect(masala1Questions.every((q) => q.group === 'masala1' && q.type === 'মাসআলা')).toBe(true);
    expect(masala2Questions.every((q) => q.group === 'masala2' && q.type === 'মাসআলা')).toBe(true);
  });
});
