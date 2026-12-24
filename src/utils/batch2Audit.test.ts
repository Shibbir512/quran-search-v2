import { describe, expect, it, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { smartTrimArabicAyahsWithMeta } from '../../utils/arabicTrim';
import { skipExistingDocIds } from '../../utils/questionService';
import { clearSurahCache, fetchSurahVerses, setOfflineQulEnabledForTest } from '../../utils/quranApiService';
import { handleFirestoreError, OperationType } from '../../firebase';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Batch 2 Audit Fixes (C7, C8, W4, W5, W7, W8, S4)', () => {
  it('C7: MarkazPrintSection and PrintablePaperView never auto-mark printed inside afterprint and require explicit confirmation', () => {
    const markazSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/MarkazPrintSection.tsx'),
      'utf8'
    );
    const printableSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'components/PrintablePaperView.tsx'),
      'utf8'
    );

    // Must prompt the user explicitly after print dialog closes
    expect(markazSrc).toContain('সব কপি কি সঠিকভাবে ছাপা হয়েছে?');
    expect(printableSrc).toContain('সব কপি কি সঠিকভাবে ছাপা হয়েছে?');

    // Extract handleAfterPrint body in MarkazPrintSection: must NOT call onMarkAsPrinted directly
    const afterPrintMatch = markazSrc.match(/const handleAfterPrint\s*=\s*\(\)\s*=>\s*\{([\s\S]*?)\};/);
    expect(afterPrintMatch).not.toBeNull();
    expect(afterPrintMatch![1]).not.toContain('onMarkAsPrinted');
    expect(afterPrintMatch![1]).toContain('setConfirmPrintedIds');

    // In PrintablePaperView, attachAfterPrint callbacks must NOT call recordPrintEntries directly
    const attachMatches = Array.from(
      printableSrc.matchAll(/attachAfterPrint\(\(\)\s*=>\s*\{([\s\S]*?)\}\);/g)
    );
    expect(attachMatches.length).toBeGreaterThanOrEqual(3);
    for (const m of attachMatches) {
      expect(m[1]).not.toContain('recordPrintEntries');
      expect(m[1]).toContain('setPendingPrintConfirm');
    }
  });

  it('C8: markazPrint.css keeps .print-only-batch off-screen at 210mm width and batchPdfService uses flushSync + 147mm overflow check', () => {
    const css = fs.readFileSync(
      path.resolve(process.cwd(), 'src/styles/markazPrint.css'),
      'utf8'
    );
    const pdfSvc = fs.readFileSync(
      path.resolve(process.cwd(), 'utils/batchPdfService.ts'),
      'utf8'
    );

    expect(css).toContain('left: -9999px;');
    expect(css).toContain('width: 210mm;');
    expect(css).toContain('visibility: hidden;');
    expect(pdfSvc).toContain('flushSync');
    expect(pdfSvc).toContain('loadRequiredPrintFonts');
    expect(pdfSvc).toContain('১৪৭মিমি উচ্চতা অতিক্রম');
  });

  it('W4: treats U+08E2 and bare non-letter marks as non-words so they never start a closing snippet or hide dangling particles', () => {
    // Bare U+08E2 (Arabic Disputed End of Ayah) immediately before "ثُمَّ"
    const textWithU08E2 =
      'كِتَابٌ أُنزِلَ إِلَيْكَ مُبَارَكٌ لِيَدَّبَّرُوا آيَاتِهِ وَلِيَتَذَكَّرَ أُولُو الْأَلْبَابِ \u08E2 ثُمَّ قَوْمٍ يَعْقِلُونَ بِرَحْمَةٍ عَظِيمَةٍ';

    const tight = smartTrimArabicAyahsWithMeta(textWithU08E2, {
      startWords: 4,
      endWords: 4,
      maxWordsPerSide: 4,
    });
    expect(tight.wasTrimmed).toBe(true);
    const firstClosingToken = tight.closingPhrase.split(' ')[0];
    expect(firstClosingToken).not.toBe('\u08E2');
    expect(firstClosingToken).not.toBe('ثُمَّ');
    expect(firstClosingToken).toBe('قَوْمٍ');

    // Bare U+08E2 with "عَنْ" in roomy cap pulls back cleanly to a real Arabic word
    const textWithAn =
      'كَتَبَ اللَّهُ الرَّحْمَةَ عَلَى نَفْسِهِ لِيَجْمَعَنَّكُمْ يَوْمَ الْقِيَامَةِ \u08E2 عَنْ كُلِّ مَكَانٍ بَعِيدٍ قَرِيبٍ';
    const roomy = smartTrimArabicAyahsWithMeta(textWithAn, {
      startWords: 4,
      endWords: 4,
      maxWordsPerSide: 7,
    });
    expect(roomy.wasTrimmed).toBe(true);
    const roomyFirstClosing = roomy.closingPhrase.split(' ')[0];
    expect(roomyFirstClosing).not.toBe('\u08E2');
    expect(roomyFirstClosing).not.toBe('عَنْ');
  });

  it('W5: AddQuestion skips auto-trim and disables button when manual separator (...) is already present', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'components/AddQuestion.tsx'),
      'utf8'
    );
    expect(src).toContain('hasManualSeparator');
    expect(src).toContain('if (hasManualSeparator(target.text))');
    expect(src).toContain('disabled={!question.text.trim() || hasManualSeparator(question.text)}');
  });

  it('W7: fetchSurahVerses rejects truncated surah responses before caching', async () => {
    await clearSurahCache();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          code: 200,
          data: {
            // Surah 1 (Al-Fatihah) expects 7 ayahs — return only 5 (truncated)
            ayahs: [1, 2, 3, 4, 5].map((n) => ({
              numberInSurah: n,
              text: `آية ${n}`,
            })),
          },
        }),
      })
    );

    setOfflineQulEnabledForTest(false);
    try {
      await expect(fetchSurahVerses(1, 1)).rejects.toThrow(/অসম্পূর্ণ আয়াত/);
    } finally {
      setOfflineQulEnabledForTest(true);
    }
  });

  it('W8: skipExistingDocIds halts on both PERMISSION_DENIED collisions and network/timeout errors', async () => {
    const items = [
      { docId: 'doc_1' },
      { docId: 'doc_2' },
    ];

    // Existing own doc is skipped; missing doc (false) is kept for create
    const cleanRes = await skipExistingDocIds(items, async (id) => id === 'doc_1');
    expect(cleanRes.alreadyThere).toEqual(['doc_1']);
    expect(cleanRes.missing).toEqual([{ docId: 'doc_2' }]);

    // PERMISSION_DENIED now signals a cross-owner collision or rules denial and MUST halt
    await expect(
      skipExistingDocIds(items, async (id) => {
        if (id === 'doc_1') return true;
        throw Object.assign(new Error('PERMISSION_DENIED'), { code: 'permission-denied' });
      })
    ).rejects.toThrow(/PERMISSION_DENIED/);

    // Network/timeout error MUST also halt instead of misclassifying as missing
    await expect(
      skipExistingDocIds(items, async () => {
        throw new Error('Failed to fetch: network unavailable');
      })
    ).rejects.toThrow(/নেটওয়ার্ক ত্রুটি/);
  });

  it('S4: handleFirestoreError never leaks raw user email or UID into thrown error messages', () => {
    expect(() =>
      handleFirestoreError(new Error('Access denied'), OperationType.LIST, 'questionPapers')
    ).toThrow(/Firestore list failed/);

    try {
      handleFirestoreError(new Error('Access denied'), OperationType.LIST, 'questionPapers');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).not.toContain('userId');
      expect(msg).not.toContain('email');
      expect(msg).not.toContain('providerInfo');
    }
  });
});
