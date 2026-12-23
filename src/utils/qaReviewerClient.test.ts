import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyTrimSuggestionSafely,
  generateMarkazAuditReport,
  reviewSuspiciousTrims,
  sanitizeAuditMetrics,
  type MarkazAuditMetrics,
} from './qaReviewerClient';
import { MarkazQaPanel } from '../components/MarkazQaPanel';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('qaReviewerClient (Free-Tier Safe AI QA Reviewer Layer)', () => {
  const sampleTokens = [
    'وَإِذْ',
    'قُلْنَا',
    'لِلْمَلَائِكَةِ',
    'اسْجُدُوا',
    'لِآدَمَ',
    'فَسَجَدُوا',
    'إِلَّا',
    'إِبْلِيسَ',
    'أَبَىٰ',
    'وَاسْتَكْبَرَ',
    'وَكَانَ',
    'مِنَ',
    'الْكَافِرِينَ',
  ]; // length = 13

  it('rejects out-of-bounds, overlapping, and non-integer AI token indices and accepts valid cuts', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            {
              rangeKey: 'bad_start_low',
              status: 'flagged',
              suggestedStartEndIndex: 1, // < 2 -> invalid
              suggestedEndStartIndex: 9,
              reasonBn: 'শুরুর কাট ছোট',
            },
            {
              rangeKey: 'bad_overlap',
              status: 'flagged',
              suggestedStartEndIndex: 7,
              suggestedEndStartIndex: 9, // <= 7 + 2 -> invalid
              reasonBn: 'ওভারল্যাপ',
            },
            {
              rangeKey: 'bad_end_oob',
              status: 'flagged',
              suggestedStartEndIndex: 4,
              suggestedEndStartIndex: 13, // >= len -> invalid
              reasonBn: 'সীমার বাইরে',
            },
            {
              rangeKey: 'bad_float',
              status: 'flagged',
              suggestedStartEndIndex: 4.5, // non-integer -> invalid
              suggestedEndStartIndex: 10,
              reasonBn: 'দশমিক ইনডেক্স',
            },
            {
              rangeKey: 'good_cut',
              status: 'flagged',
              suggestedStartEndIndex: 4, // 0..4 (5 words)
              suggestedEndStartIndex: 9, // 9..12 (4 words), gap = 5..8 (4 words)
              reasonBn: 'অর্থপূর্ণ বিরতি প্রস্তাবিত',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const results = await reviewSuspiciousTrims([
      { rangeKey: 'bad_start_low', tokens: sampleTokens, startEndIndex: 4, endStartIndex: 9 },
      { rangeKey: 'bad_overlap', tokens: sampleTokens, startEndIndex: 4, endStartIndex: 9 },
      { rangeKey: 'bad_end_oob', tokens: sampleTokens, startEndIndex: 4, endStartIndex: 9 },
      { rangeKey: 'bad_float', tokens: sampleTokens, startEndIndex: 4, endStartIndex: 9 },
      { rangeKey: 'good_cut', tokens: sampleTokens, startEndIndex: 6, endStartIndex: 10 },
    ]);

    expect(results[0].suggestedStartEndIndex).toBeNull();
    expect(results[1].suggestedEndStartIndex).toBeNull();
    expect(results[2].suggestedEndStartIndex).toBeNull();
    expect(results[3].suggestedStartEndIndex).toBeNull();

    const good = results[4];
    expect(good.suggestedStartEndIndex).toBe(4);
    expect(good.suggestedEndStartIndex).toBe(9);

    const sliced = applyTrimSuggestionSafely(
      sampleTokens,
      good.suggestedStartEndIndex,
      good.suggestedEndStartIndex
    );
    expect(sliced).toBe(
      'وَإِذْ قُلْنَا لِلْمَلَائِكَةِ اسْجُدُوا لِآدَمَ ... وَاسْتَكْبَرَ وَكَانَ مِنَ الْكَافِرِينَ'
    );
    expect(applyTrimSuggestionSafely(sampleTokens, 7, 9)).toBeNull();
  });

  it('produces complete deterministic Bengali offline audit fallback for all 3 verdict tiers', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network offline'));

    const readyReport = await generateMarkazAuditReport({
      totalSets: 60,
      decadeMode: '1-10',
      policyViolations: 0,
      intraMarkazDuplicates: 0,
      regionPercentages: { start: 33, middle: 34, end: 33 },
      difficultyBalanceRatio: 0.9,
      topReusedRangesCount: 0,
      flaggedTrimCount: 0,
    });
    expect(readyReport.isOfflineFallback).toBe(true);
    expect(readyReport.verdict).toBe('প্রিন্টের জন্য প্রস্তুত');

    const warnReport = await generateMarkazAuditReport({
      totalSets: 60,
      decadeMode: '11-20',
      policyViolations: 0,
      intraMarkazDuplicates: 0,
      regionPercentages: { start: 40, middle: 30, end: 30 },
      difficultyBalanceRatio: 0.5,
      topReusedRangesCount: 2,
      flaggedTrimCount: 3,
    });
    expect(warnReport.verdict).toBe('সতর্কতাসহ প্রস্তুত');
    expect(warnReport.warningsBn.length).toBeGreaterThanOrEqual(1);

    const criticalReport = await generateMarkazAuditReport({
      totalSets: 60,
      decadeMode: '21-30',
      policyViolations: 1,
      intraMarkazDuplicates: 2,
      regionPercentages: { start: 33, middle: 34, end: 33 },
      difficultyBalanceRatio: 0.8,
      topReusedRangesCount: 3,
      flaggedTrimCount: 0,
    });
    expect(criticalReport.verdict).toBe('পুনর্বিবেচনা প্রয়োজন');

    // Panel renders cleanly in Bengali
    const html = renderToStaticMarkup(React.createElement(MarkazQaPanel, { report: readyReport }));
    expect(html).toContain('প্রিন্টের জন্য প্রস্তুত');
    expect(html).toContain('অফলাইন বিশ্লেষণ');
    expect(html).toContain('Noto Sans Bengali');
  });

  it('strips any PII, Markaz names, or raw papers from MarkazAuditMetrics sent to /api/qa-review', async () => {
    const leakyPayload = {
      totalSets: 50,
      decadeMode: '1-10',
      policyViolations: 0,
      intraMarkazDuplicates: 0,
      regionPercentages: { start: 34, middle: 33, end: 33 },
      difficultyBalanceRatio: 0.85,
      topReusedRangesCount: 1,
      flaggedTrimCount: 0,
      markazName: 'গোপন মাদরাসা নাম',
      madrasaCode: 'M-999',
      rawPapers: [{ secret: 'do-not-send' }],
    } as MarkazAuditMetrics;

    const clean = sanitizeAuditMetrics(leakyPayload);
    expect(Object.keys(clean).sort()).toEqual([
      'decadeMode',
      'difficultyBalanceRatio',
      'flaggedTrimCount',
      'intraMarkazDuplicates',
      'policyViolations',
      'regionPercentages',
      'topReusedRangesCount',
      'totalSets',
    ]);
    expect(JSON.stringify(clean)).not.toContain('গোপন মাদরাসা নাম');
    expect(JSON.stringify(clean)).not.toContain('M-999');

    let capturedBody = '';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      capturedBody = String(init?.body || '');
      return new Response(
        JSON.stringify({
          report: {
            verdict: 'প্রিন্টের জন্য প্রস্তুত',
            summaryBn: 'সব ঠিক আছে।',
            highlightsBn: ['ভালো বণ্টন'],
            warningsBn: [],
            actionBn: 'প্রিন্ট করুন।',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    await generateMarkazAuditReport(leakyPayload);
    expect(capturedBody).not.toContain('গোপন মাদরাসা নাম');
    expect(capturedBody).not.toContain('M-999');
    expect(capturedBody).not.toContain('do-not-send');
  });
});
