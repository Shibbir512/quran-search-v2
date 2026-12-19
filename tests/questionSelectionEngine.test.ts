import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  smartTrimArabicAyahs,
  smartTrimArabicAyahsWithMeta,
} from '../utils/arabicTrim';
import {
  buildMushafIndex,
  calculateAyahRangeLines,
  findVerifiedPageForVerse,
  getPageRegion,
  getVerifiedMushafPages,
  loadDefaultMutashabihatDataset,
  loadFullMushafDataset,
  validateMushafDataset,
  validateMutashabihatDataset,
} from '../utils/mushafDataStore';
import {
  PolicyEngineError,
  createPolicyEngineContext,
  isMutashabihatStrictlyInDecade,
  selectExamBatch,
  selectExamPaper,
} from '../utils/questionSelectionEngine';
import { buildPdfExportChunks } from '../utils/batchPdfService';
import type { MushafDataset, MutashabihatDataset } from '../utils/mushafTypes';

function loadJson(relPath: string): unknown {
  const fullPath = path.resolve(process.cwd(), relPath);
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

function makeVerifiedClone(
  mushaf: MushafDataset,
  mut: MutashabihatDataset
): { mushaf: MushafDataset; mut: MutashabihatDataset } {
  return {
    mushaf: {
      ...mushaf,
      verified: true,
      is_sample: false,
      pages: mushaf.pages.map((p) => ({
        ...p,
        verification_status: 'verified',
      })),
    },
    mut: {
      ...mut,
      verified: true,
      is_sample: false,
      entries: mut.entries.map((e) => ({
        ...e,
        verified: true,
        verification_status: 'verified',
      })),
    },
  };
}

test('Smart Auto-Trim preserves harakat, ignores waqf symbols, and avoids dangling prepositions', () => {
  const raw =
    'وَإِذْ قُلْنَا لِلْمَلَائِكَةِ اسْجُدُوا لِآدَمَ فَسَجَدُوا إِلَّا إِبْلِيسَ أَبَىٰ وَاسْتَكْبَرَ وَكَانَ مِنَ الْكَافِرِينَ ۝ وَقُلْنَا يَا آدَمُ اسْكُنْ أَنتَ وَزَوْجُكَ الْجَنَّةَ وَكُلَا مِنْهَا رَغَدًا حَيْثُ شِئْتُمَا';
  const result = smartTrimArabicAyahsWithMeta(raw);

  assert.equal(result.wasTrimmed, true);
  assert.ok(result.text.includes(' ... '));
  // Harakat/tashdid preserved
  assert.ok(result.openingPhrase.includes('لِلْمَلَائِكَةِ'));
  assert.ok(result.closingPhrase.includes('رَغَدًا'));
  // Does not end opening phrase on dangling preposition like في / من / على or إلا
  const danglingCase =
    'أُولَٰئِكَ عَلَىٰ هُدًى فِي قُلُوبِهِم مَّرَضٌ فَزَادَهُمُ اللَّهُ مَرَضًا وَلَهُمْ عَذَابٌ أَلِيمٌ بِمَا كَانُوا يَكْذِبُونَ';
  const danglingRes = smartTrimArabicAyahsWithMeta(danglingCase, { startWords: 4, endWords: 4 });
  assert.ok(!danglingRes.openingPhrase.endsWith('فِي'));

  // Ayat al-Kursi (2:255): must NOT stop opening phrase on إِلَّا
  const ayatAlKursi =
    'اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ ۚ لَا تَأْخُذُهُ سِنَةٌ وَلَا نَوْمٌ ۚ لَّهُ مَا فِي السَّمَاوَاتِ وَمَا فِي الْأَرْضِ ۗ مَن ذَا الَّذِي يَشْفَعُ عِندَهُ إِلَّا بِإِذْنِهِ ۚ يَعْلَمُ مَا بَيْنَ أَيْدِيهِمْ وَمَا خَلْفَهُمْ ۖ وَلَا يُحِيطُونَ بِشَيْءٍ مِّنْ عِلْمِهِ إِلَّا بِمَا شَاءَ ۚ وَسِعَ كُرْسِيُّهُ السَّمَاوَاتِ وَالْأَرْضَ ۖ وَلَا يَئُودُهُ حِفْظُهُمَا ۚ وَهُوَ الْعَلِيُّ الْعَظِيمُ';
  const kursiRes = smartTrimArabicAyahsWithMeta(ayatAlKursi, { startWords: 4, endWords: 4 });
  assert.ok(!kursiRes.openingPhrase.endsWith('إِلَّا'));
  assert.ok(kursiRes.openingPhrase.includes('هُوَ'));

  // Short text untouched, empty safe
  assert.equal(smartTrimArabicAyahs('بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ'), 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ');
  assert.equal(smartTrimArabicAyahs('   '), '');
});

test('Verified 610-page JSON lookup returns exact online & print pages with all 610 pages verified', () => {
  const allPages = getVerifiedMushafPages(false);
  const strictlyVerified = getVerifiedMushafPages(true);

  assert.equal(allPages.length, 610);
  assert.equal(strictlyVerified.length, 610);

  const p1 = findVerifiedPageForVerse(1, 1);
  assert.ok(p1);
  assert.equal(p1.online_page, 1);
  assert.equal(p1.print_page, 2);

  // Page 2 ends at 2:5 and page 3 starts at 2:6 per Quran.pdf
  assert.equal(findVerifiedPageForVerse(2, 5, true)?.online_page, 2);
  assert.equal(findVerifiedPageForVerse(2, 6, true)?.online_page, 3);

  // Fixed pages 416, 423, 461 & PDF-verified pages 30, 42, 211, 233
  assert.equal(findVerifiedPageForVerse(2, 195, true)?.online_page, 30);
  assert.equal(findVerifiedPageForVerse(32, 19, true)?.online_page, 416);
  assert.equal(findVerifiedPageForVerse(33, 37, true)?.online_page, 423);
  assert.equal(findVerifiedPageForVerse(39, 24, true)?.online_page, 461);

  const p610 = findVerifiedPageForVerse(114, 6);
  assert.ok(p610);
  assert.equal(p610.online_page, 610);
  assert.equal(p610.print_page, 611);
});

test('15-line Mushaf validator & cross-page line calculation work accurately', () => {
  assert.equal(getPageRegion(1), 'start');
  assert.equal(getPageRegion(5), 'start');
  assert.equal(getPageRegion(6), 'middle');
  assert.equal(getPageRegion(10), 'middle');
  assert.equal(getPageRegion(11), 'end');
  assert.equal(getPageRegion(15), 'end');

  const mushafRes = validateMushafDataset(loadJson('data/mushaf_15line_sample.json'));
  assert.equal(mushafRes.valid, true);
  assert.ok(mushafRes.dataset);

  const index = buildMushafIndex(mushafRes.dataset);
  // Cross-page range from page 3 into page 4 (Surah 2:11-18)
  const cross = calculateAyahRangeLines(index, 2, 11, 18);
  assert.ok(cross);
  assert.equal(cross.crosses_page, true);
  assert.equal(cross.start_page, 3);
  assert.equal(cross.end_page, 4);
  assert.equal(cross.start_print_page, 4);
  assert.equal(cross.end_print_page, 5);
  assert.ok(cross.line_count >= 10 && cross.line_count <= 15);

  // Reject invalid 14-line page
  const invalidRes = validateMushafDataset({
    pages: [{ page_number: 1, juz_number: 1, lines: [] }],
  });
  assert.equal(invalidRes.valid, false);
});

test('Policy v1.0 enforces verified-only rule unless allow_sample is specified', () => {
  const mushafRes = validateMushafDataset(loadJson('data/mushaf_15line_sample.json'));
  const mutRes = validateMutashabihatDataset(loadJson('data/mutashabihat_sample.json'));
  assert.ok(mushafRes.dataset && mutRes.dataset);

  assert.throws(
    () =>
      createPolicyEngineContext(mushafRes.dataset!, mutRes.dataset!, {
        verificationPolicy: 'verified_only',
      }),
    (err: unknown) => err instanceof PolicyEngineError && err.code === 'UNVERIFIED_DATASET'
  );
});

test('Policy v1.0 rejects out-of-decade mutashabihat references', () => {
  assert.equal(
    isMutashabihatStrictlyInDecade(
      {
        id: 'bad_cross_decade',
        primary_surah: 2,
        primary_ayah: 5,
        juz_number: 1,
        decade: '1-10',
        type: 'different_surah',
        difficulty: 3,
        verified: true,
        references: [{ surah_number: 31, ayah_number: 5, juz_number: 21 }],
      },
      '1-10'
    ),
    false
  );
});

test('Policy v1.0 selects valid 3-question papers for all decade modes with middle placement & 10-12 lines', () => {
  const mushafSample = validateMushafDataset(loadJson('data/mushaf_15line_sample.json')).dataset!;
  const mutSample = validateMutashabihatDataset(loadJson('data/mutashabihat_sample.json')).dataset!;
  const { mushaf, mut } = makeVerifiedClone(mushafSample, mutSample);

  const ctx = createPolicyEngineContext(mushaf, mut, {
    verificationPolicy: 'verified_only',
  });

  // Test all_three mode (1 from each decade)
  const allThreePaper = selectExamPaper(ctx, {
    decadeMode: 'all_three',
    examCenterCode: '1001',
    examCenterName: 'Test Center',
    verificationPolicy: 'verified_only',
    seed: 101,
  });

  assert.equal(allThreePaper.questions.length, 3);
  const [q1, q2, q3] = allThreePaper.questions;

  // Decade checks
  assert.equal(q1.decade, '1-10');
  assert.equal(q2.decade, '11-20');
  assert.equal(q3.decade, '21-30');

  // Length checks (10-12 lines)
  for (const q of allThreePaper.questions) {
    assert.ok(q.line_count >= 10 && q.line_count <= 12, `Expected 10-12 lines, got ${q.line_count}`);
    assert.equal(q.verification_status, 'verified');
  }

  // Q1 Easy
  assert.equal(q1.role, 'Q1_EASY');
  assert.equal(q1.difficulty, 'easy');
  assert.equal(q1.mutashabihat.length, 0);

  // Q2 & Q3 Middle Placement Rule & distinct mutashabihat
  for (const q of [q2, q3]) {
    assert.ok(q.mutashabihat.length >= 1);
    for (const m of q.mutashabihat) {
      assert.ok(
        m.primary_ayah > q.from_ayah && m.primary_ayah < q.to_ayah,
        `Mutashabihat ${m.primary_surah}:${m.primary_ayah} must be strictly inside ${q.from_ayah}-${q.to_ayah}`
      );
      assert.ok(isMutashabihatStrictlyInDecade(m, q.decade));
    }
  }

  const q2Ids = new Set(q2.mutashabihat.map((m) => m.id));
  assert.equal(
    q3.mutashabihat.some((m) => q2Ids.has(m.id)),
    false,
    'Q3 mutashabihat must be distinct from Q2'
  );

  // Also test single-decade modes ('1-10', '11-20', '21-30')
  for (const mode of ['1-10', '11-20', '21-30'] as const) {
    const paper = selectExamPaper(ctx, {
      decadeMode: mode,
      verificationPolicy: 'verified_only',
      seed: 202,
    });
    for (const q of paper.questions) {
      assert.equal(q.decade, mode);
      assert.ok(q.line_count >= 10 && q.line_count <= 12);
    }
  }
});

test('Policy v1.0 batch generation rotates candidates across centers and updates history', () => {
  const mushafSample = validateMushafDataset(loadJson('data/mushaf_15line_sample.json')).dataset!;
  const mutSample = validateMutashabihatDataset(loadJson('data/mutashabihat_sample.json')).dataset!;

  const ctx = createPolicyEngineContext(mushafSample, mutSample, {
    verificationPolicy: 'allow_sample',
  });

  const targets = Array.from({ length: 30 }, (_, i) => ({
    examCenterCode: String(1000 + i),
    examCenterName: `Center ${i + 1}`,
    markaz: 'নরসিংদী সদর',
    marhala: 'ত্রিশ পারা',
    paraGroup: '১-৩০',
    decadeMode: 'all_three' as const,
  }));

  const { papers, historyIndex } = selectExamBatch(ctx, targets, {
    verificationPolicy: 'allow_sample',
    baseSeed: 500,
    batchId: 'test_batch',
  });

  assert.equal(papers.length, 30);
  assert.equal(historyIndex.records.length, 90);
  // Ensure batch rotates across multiple distinct ranges rather than repeating the exact same 3 questions
  assert.ok(historyIndex.rangeCounts.size > 3);
});

test('Policy v1.0 achieves 3-region diversity, difficulty balance, and 3,000-paper throughput', () => {
  const mushafSample = validateMushafDataset(loadJson('data/mushaf_15line_sample.json')).dataset!;
  const mutSample = validateMutashabihatDataset(loadJson('data/mutashabihat_sample.json')).dataset!;
  const { mushaf, mut } = makeVerifiedClone(mushafSample, mutSample);

  const ctx = createPolicyEngineContext(mushaf, mut, {
    verificationPolicy: 'verified_only',
  });

  // Check single paper difficulty balance & region diversity
  const paper = selectExamPaper(ctx, {
    decadeMode: 'all_three',
    verificationPolicy: 'verified_only',
    seed: 777,
  });
  assert.equal(paper.difficulty_profile[0], 'easy');
  assert.notEqual(paper.difficulty_profile[1], paper.difficulty_profile[2]);
  assert.equal(paper.region_diversity_count, 3);

  // Verify 3,000-paper batch generation completes quickly with zero errors
  const targets3000 = Array.from({ length: 3000 }, (_, i) => ({
    examCenterCode: String(10000 + i),
    examCenterName: `Madrasa ${i + 1}`,
    markaz: 'নরসিংদী সদর',
    marhala: 'ত্রিশ পারা',
    paraGroup: '১-৩০',
    decadeMode: 'all_three' as const,
  }));

  const t0 = Date.now();
  const { papers, historyIndex } = selectExamBatch(ctx, targets3000, {
    verificationPolicy: 'verified_only',
    baseSeed: 1000,
    batchId: 'perf_3000',
  });
  const elapsedMs = Date.now() - t0;

  assert.equal(papers.length, 3000);
  assert.equal(historyIndex.records.length, 9000);
  assert.ok(elapsedMs < 15000, `Expected 3000 papers in <15s, took ${elapsedMs}ms`);
});

test('Default Mutashabihat DB (Waqar144 CC0) enforces strict same-decade references and page mapping', async () => {
  const db = await loadDefaultMutashabihatDataset();
  assert.equal(db.verified, true);
  assert.equal(db.entries.length, 787);

  for (const entry of db.entries) {
    assert.ok(isMutashabihatStrictlyInDecade(entry, entry.decade), `Entry ${entry.id} has cross-decade reference`);
    assert.ok(entry.page_number && entry.page_number >= 1 && entry.page_number <= 610);
    assert.ok(entry.type === 'same_surah' || entry.type === 'different_surah');
  }
});

test('Batch PDF chunker splits 3,000 papers cleanly into safe 100-paper and center-wise files', () => {
  const mockPapers = Array.from({ length: 3000 }, (_, i) => ({
    marhala: 'ত্রিশ পারা',
    paraGroup: '১-৩০',
    markaz: i < 150 ? 'Narsingdi' : 'Madhabdi',
    madrasa: String(1000 + i),
    madrasaName: `Madrasa ${i + 1}`,
    examTitle: '',
    quranQuestions: [],
    tajweedQuestionIds: [],
    duaMasalaQuestionIds: [],
    tajweedSnapshot: [],
    duaMasalaSnapshot: [],
  }));

  const fixedChunks = buildPdfExportChunks(mockPapers, { mode: 'fixed', chunkSize: 100 });
  assert.equal(fixedChunks.length, 30);
  assert.equal(fixedChunks[0].fileName, 'Quran_Exam_Batch_0001-0100.pdf');
  assert.equal(fixedChunks[29].fileName, 'Quran_Exam_Batch_2901-3000.pdf');

  const centerChunks = buildPdfExportChunks(mockPapers.slice(0, 250), {
    mode: 'by_markaz',
    chunkSize: 100,
  });
  assert.equal(centerChunks.length, 3); // Narsingdi (100 + 50) + Madhabdi (100)
  assert.ok(centerChunks.every((c) => c.papers.length <= 100));
});

test('Full 610-page 15-line Mushaf + Mutashabihat DB passes 100-paper Policy v1.0 dry-run across all 4 modes', async () => {
  const [fullMushaf, mutDb] = await Promise.all([
    loadFullMushafDataset(),
    loadDefaultMutashabihatDataset(),
  ]);

  assert.equal(fullMushaf.pages.length, 610);
  assert.equal(fullMushaf.verified, true);

  const ctx = createPolicyEngineContext(fullMushaf, mutDb, {
    verificationPolicy: 'verified_only',
  });

  const modes = ['1-10', '11-20', '21-30', 'all_three'] as const;
  const targets = Array.from({ length: 100 }, (_, i) => ({
    examCenterCode: String(2000 + i),
    examCenterName: `Center ${i + 1}`,
    markaz: 'নরসিংদী সদর',
    marhala: 'দশ/ত্রিশ পারা',
    paraGroup: modes[i % 4],
    decadeMode: modes[i % 4],
  }));

  const { papers, historyIndex } = selectExamBatch(ctx, targets, {
    verificationPolicy: 'verified_only',
    baseSeed: 2026,
    batchId: 'full_610_dryrun',
  });

  assert.equal(papers.length, 100);
  let div3Count = 0;
  let balancedCount = 0;

  for (const p of papers) {
    const [q1, q2, q3] = p.questions;
    assert.equal(q1.difficulty, 'easy');
    assert.equal(q1.mutashabihat.length, 0);

    for (const q of [q2, q3]) {
      assert.ok(q.mutashabihat.length >= 1);
      for (const m of q.mutashabihat) {
        assert.ok(m.primary_ayah > q.from_ayah && m.primary_ayah < q.to_ayah);
        assert.ok(isMutashabihatStrictlyInDecade(m, q.decade));
      }
    }

    const q2Ids = new Set(q2.mutashabihat.map((m) => m.id));
    assert.equal(q3.mutashabihat.some((m) => q2Ids.has(m.id)), false);

    for (const q of p.questions) {
      assert.ok(q.line_count >= 10 && q.line_count <= 12);
      assert.equal(q.verification_status, 'verified');
    }

    if (p.region_diversity_count === 3) div3Count++;
    if (p.difficulty_profile[1] !== p.difficulty_profile[2]) balancedCount++;
  }

  assert.ok(div3Count >= 90, `Expected >=90 papers with all 3 regions, got ${div3Count}`);
  assert.ok(balancedCount >= 80, `Expected >=80 papers with balanced Q2!=Q3 difficulty, got ${balancedCount}`);
  assert.ok(historyIndex.rangeCounts.size >= 150, `Expected broad range spread, got ${historyIndex.rangeCounts.size}`);
});

test('smartTrimArabicAyahs handles all 8 edge cases (empty, short, harakat, waqf, dangling start/end, custom options, whitespace)', () => {
  // 1. Empty / whitespace
  assert.equal(smartTrimArabicAyahs(''), '');
  assert.equal(smartTrimArabicAyahs('   \n\t  '), '');

  // 2. Short range (<= 10 words) returned verbatim
  const shortText = 'الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ الرَّحْمَٰنِ الرَّحِيمِ مَالِكِ يَوْمِ الدِّينِ';
  assert.equal(smartTrimArabicAyahs(shortText), shortText);

  // 3. Long range preserves harakat & tashdid with 4 start + 4 end words
  const longText =
    'كِتَابٌ أُنزِلَ إِلَيْكَ مُبَارَكٌ لِيَدَّبَّرُوا آيَاتِهِ وَلِيَتَذَكَّرَ أُولُو الْأَلْبَابِ الصَّادِقُونَ الْمُتَّقُونَ الْعَابِدُونَ الشَّاكِرُونَ';
  assert.equal(
    smartTrimArabicAyahs(longText),
    'كِتَابٌ أُنزِلَ إِلَيْكَ مُبَارَكٌ ... الصَّادِقُونَ الْمُتَّقُونَ الْعَابِدُونَ الشَّاكِرُونَ'
  );

  // 4. Waqf marks & ayah numbers are not counted as words
  const textWithMarkers =
    'كِتَابٌ ۖ أُنزِلَ ۚ إِلَيْكَ ١ مُبَارَكٌ لِيَدَّبَّرُوا آيَاتِهِ وَلِيَتَذَكَّرَ ٢ أُولُو الْأَلْبَابِ ۖ الصَّادِقُونَ ۚ الْمُتَّقُونَ الْعَابِدُونَ ٣ الشَّاكِرُونَ';
  const markerRes = smartTrimArabicAyahs(textWithMarkers);
  assert.equal(markerRes.startsWith('كِتَابٌ ۖ أُنزِلَ ۚ إِلَيْكَ ١ مُبَارَكٌ'), true);
  assert.equal(markerRes.endsWith('الصَّادِقُونَ ۚ الْمُتَّقُونَ الْعَابِدُونَ ٣ الشَّاكِرُونَ'), true);
  assert.ok(markerRes.includes(' ... '));

  // 5. Dangling start preposition (فِي) pulls the next word
  const textWithDanglingStart =
    'جَعَلَ اللَّهُ النُّورَ فِي السَّمَاوَاتِ وَالْأَرْضِ وَمَا بَيْنَهُمَا مِنَ الْآيَاتِ الْبَيِّنَاتِ لِقَوْمٍ يَعْقِلُونَ';
  assert.equal(
    smartTrimArabicAyahs(textWithDanglingStart).startsWith('جَعَلَ اللَّهُ النُّورَ فِي السَّمَاوَاتِ ... '),
    true
  );

  // 6. Dangling preposition before closing snippet (مِنْ) is pulled into closing snippet
  const textWithDanglingEnd =
    'كَتَبَ اللَّهُ الرَّحْمَةَ عَلَى نَفْسِهِ لِيَجْمَعَنَّكُمْ يَوْمَ الْقِيَامَةِ مِنْ كُلِّ مَكَانٍ بَعِيدٍ قَرِيبٍ';
  assert.equal(
    smartTrimArabicAyahs(textWithDanglingEnd).endsWith(' ... مِنْ كُلِّ مَكَانٍ بَعِيدٍ قَرِيبٍ'),
    true
  );

  // 7. Custom options (startWords, endWords, separator)
  const customLong =
    'وَسَارِعُوا إِلَى مَغْفِرَةٍ رَبِّكُمْ وَجَنَّةٍ عَرْضُهَا السَّمَاوَاتُ وَالْأَرْضُ أُعِدَّتْ لِلْمُتَّقِينَ الصَّابِرِينَ الصَّادِقِينَ';
  assert.equal(
    smartTrimArabicAyahs(customLong, {
      startWords: 3,
      endWords: 3,
      separator: ' [...] ',
    }),
    'وَسَارِعُوا إِلَى مَغْفِرَةٍ [...] لِلْمُتَّقِينَ الصَّابِرِينَ الصَّادِقِينَ'
  );

  // 8. Normalizes extra spaces and newlines into a single line
  const messyText =
    '  كِتَابٌ   أُنزِلَ\nإِلَيْكَ   مُبَارَكٌ   لِيَدَّبَّرُوا\n\nآيَاتِهِ  وَلِيَتَذَكَّرَ  أُولُو  الْأَلْبَابِ  الصَّادِقُونَ  الْمُتَّقُونَ  الْعَابِدُونَ  الشَّاكِرُونَ  ';
  assert.equal(
    smartTrimArabicAyahs(messyText),
    'كِتَابٌ أُنزِلَ إِلَيْكَ مُبَارَكٌ ... الصَّادِقُونَ الْمُتَّقُونَ الْعَابِدُونَ الشَّاكِرُونَ'
  );
});
