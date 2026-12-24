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
  generateLockedExamBatch,
  isMutashabihatStrictlyInDecade,
  resolveCanonicalEligibleRange,
  selectExamBatch,
  selectExamPaper,
  type ExamDivision,
} from '../utils/questionSelectionEngine';
import {
  DEFAULT_PREFLIGHT_OPTIONS,
  assertPlanIsLockedAndValid,
  buildPreFlightPlan,
  lockPreFlightPlan,
  type ExamCounts,
  type PreFlightOptions,
} from '../src/lib/examPreFlightEngine';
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

  // Also test single-decade modes ('1-10', '11-20', '21-30') on the tiny 4-page sample fixture
  for (const mode of ['1-10', '11-20', '21-30'] as const) {
    const paper = selectExamPaper(ctx, {
      decadeMode: mode,
      verificationPolicy: 'verified_only',
      seed: 202,
      enforcePageSpacing: false,
      enforceZeroPairOverlap: false,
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
    enforceZeroPairOverlap: false,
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
    enforcePageSpacing: false,
    enforceZeroPairOverlap: false,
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
  assert.equal(fullMushaf.verified, false);
  const verifiedPilotCount = fullMushaf.pages.filter((p) => p.verification_status === 'verified').length;
  assert.equal(verifiedPilotCount, 5);

  const ctx = createPolicyEngineContext(fullMushaf, mutDb, {
    verificationPolicy: 'allow_sample',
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
    verificationPolicy: 'allow_sample',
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
      assert.ok(q.verification_status === 'verified' || q.verification_status === 'sample');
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

  // 3. Explicit 4 start + 4 end words option preserves harakat & tashdid
  const longText =
    'كِتَابٌ أُنزِلَ إِلَيْكَ مُبَارَكٌ لِيَدَّبَّرُوا آيَاتِهِ وَلِيَتَذَكَّرَ أُولُو الْأَلْبَابِ الصَّادِقُونَ الْمُتَّقُونَ الْعَابِدُونَ الشَّاكِرُونَ';
  assert.equal(
    smartTrimArabicAyahs(longText, { startWords: 4, endWords: 4, maxWordsPerSide: 6 }),
    'كِتَابٌ أُنزِلَ إِلَيْكَ مُبَارَكٌ ... الصَّادِقُونَ الْمُتَّقُونَ الْعَابِدُونَ الشَّاكِرُونَ'
  );

  // 3b. Default keeps 8 opening words and 6 closing words
  const longerText =
    'وَإِذْ قُلْنَا لِلْمَلَائِكَةِ اسْجُدُوا لِآدَمَ فَسَجَدُوا إِلَّا إِبْلِيسَ أَبَىٰ وَاسْتَكْبَرَ وَكَانَ مِنَ الْكَافِرِينَ وَقُلْنَا يَا آدَمُ اسْكُنْ أَنتَ وَزَوْجُكَ الْجَنَّةَ وَكُلَا مِنْهَا رَغَدًا حَيْثُ شِئْتُمَا';
  const defaultTrimRes = smartTrimArabicAyahsWithMeta(longerText);
  assert.equal(defaultTrimRes.wasTrimmed, true);
  assert.equal(defaultTrimRes.openingPhrase.split(' ').length, 8);
  assert.equal(defaultTrimRes.closingPhrase.split(' ').length, 6);

  // 4. Waqf marks & ayah numbers are not counted as words
  const textWithMarkers =
    'كِتَابٌ ۖ أُنزِلَ ۚ إِلَيْكَ ١ مُبَارَكٌ لِيَدَّبَّرُوا آيَاتِهِ وَلِيَتَذَكَّرَ ٢ أُولُو الْأَلْبَابِ ۖ الصَّادِقُونَ ۚ الْمُتَّقُونَ الْعَابِدُونَ ٣ الشَّاكِرُونَ';
  const markerRes = smartTrimArabicAyahs(textWithMarkers, { startWords: 4, endWords: 4, maxWordsPerSide: 6 });
  assert.equal(markerRes.startsWith('كِتَابٌ ۖ أُنزِلَ ۚ إِلَيْكَ ١ مُبَارَكٌ'), true);
  assert.equal(markerRes.endsWith('الصَّادِقُونَ ۚ الْمُتَّقُونَ الْعَابِدُونَ ٣ الشَّاكِرُونَ'), true);
  assert.ok(markerRes.includes(' ... '));

  // 5. Dangling start preposition (فِي) pulls the next word
  const textWithDanglingStart =
    'جَعَلَ اللَّهُ النُّورَ فِي السَّمَاوَاتِ وَالْأَرْضِ وَمَا بَيْنَهُمَا مِنَ الْآيَاتِ الْبَيِّنَاتِ لِقَوْمٍ يَعْقِلُونَ';
  assert.equal(
    smartTrimArabicAyahs(textWithDanglingStart, { startWords: 4, endWords: 4, maxWordsPerSide: 6 }).startsWith('جَعَلَ اللَّهُ النُّورَ فِي السَّمَاوَاتِ ... '),
    true
  );

  // 6. Dangling preposition before closing snippet (مِنْ) must NEVER start the closing snippet
  const textWithDanglingEnd =
    'كَتَبَ اللَّهُ الرَّحْمَةَ عَلَى نَفْسِهِ لِيَجْمَعَنَّكُمْ يَوْمَ الْقِيَامَةِ مِنْ كُلِّ مَكَانٍ بَعِيدٍ قَرِيبٍ';
  assert.equal(
    smartTrimArabicAyahs(textWithDanglingEnd, { startWords: 4, endWords: 4, maxWordsPerSide: 6 }).endsWith(' ... الْقِيَامَةِ مِنْ كُلِّ مَكَانٍ بَعِيدٍ قَرِيبٍ'),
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
    smartTrimArabicAyahs(messyText, { startWords: 4, endWords: 4, maxWordsPerSide: 6 }),
    'كِتَابٌ أُنزِلَ إِلَيْكَ مُبَارَكٌ ... الصَّادِقُونَ الْمُتَّقُونَ الْعَابِدُونَ الشَّاكِرُونَ'
  );
});

test('Policy v2.0 Pre-Flight Gate rejects unlocked or stale plans and locks valid parameters', async () => {
  const fullMushaf = await loadFullMushafDataset();
  const eligibleRange = resolveCanonicalEligibleRange(fullMushaf);

  assert.equal(eligibleRange.startSurahMin, 2);
  assert.equal(eligibleRange.startPage, 4);
  assert.equal(eligibleRange.endPageStrict, 597);
  assert.equal(eligibleRange.endSurahMax, 88);
  assert.equal(eligibleRange.endAyahMax, 26);

  const counts: ExamCounts = {
    p10_b1: 10,
    p10_b2: 10,
    p10_b3: 10,
    p20_12: 10,
    p20_23: 10,
    p20_13: 10,
    p30: 20,
  };
  const options: PreFlightOptions = {
    ...DEFAULT_PREFLIGHT_OPTIONS,
    targetBatches: 2,
    maxReuse: 4,
    maxPerPageLimit: 8,
  };

  assert.throws(
    () => assertPlanIsLockedAndValid(null, counts, options, eligibleRange),
    /PREFLIGHT_NOT_LOCKED/
  );

  const plan = buildPreFlightPlan(counts, options, eligibleRange);
  assert.equal(plan.effectiveDivisor, 2);
  assert.equal(plan.twentyParaRecipes.p20_12.twoFirstOneSecond, 5);
  assert.equal(plan.twentyParaRecipes.p20_12.oneFirstTwoSecond, 5);

  const locked = lockPreFlightPlan(plan);
  assert.doesNotThrow(() => assertPlanIsLockedAndValid(locked, counts, options, eligibleRange));

  // Mutating any input invalidates the signature and throws PREFLIGHT_STALE
  assert.throws(
    () =>
      assertPlanIsLockedAndValid(
        locked,
        { ...counts, p30: 21 },
        options,
        eligibleRange
      ),
    /PREFLIGHT_STALE/
  );
  assert.throws(
    () =>
      assertPlanIsLockedAndValid(
        locked,
        counts,
        { ...options, maxReuse: 5 },
        eligibleRange
      ),
    /PREFLIGHT_STALE/
  );
});

test('Policy v2.0 Paper Assembly enforces 88:26 clamping, |page_i - page_j| >= 2, 7 divisions, and zero pair-overlap', async () => {
  const fullMushaf = await loadFullMushafDataset();
  const defaultMut = await loadDefaultMutashabihatDataset();
  const ctx = createPolicyEngineContext(fullMushaf, defaultMut, {
    verificationPolicy: 'allow_sample',
  });
  const eligibleRange = resolveCanonicalEligibleRange(fullMushaf);

  // 1. Canonical candidate boundary check across all decades (2:16 .. 88:26)
  for (const decade of ['1-10', '11-20', '21-30'] as const) {
    const candidates = ctx.candidatesByDecade.get(decade) || [];
    assert.ok(candidates.length > 0, `Expected candidates for ${decade}`);
    for (const cand of candidates) {
      assert.ok(cand.surah_number >= 2, `Surah ${cand.surah_number} must be >= 2`);
      if (cand.surah_number === 2) {
        assert.ok(cand.from_ayah >= 16, `Surah 2 question must start >= 2:16, got 2:${cand.from_ayah}`);
      }
      assert.ok(cand.surah_number <= 88, `Surah ${cand.surah_number} must be <= 88 (no 89+)`);
      if (cand.surah_number === 88) {
        assert.ok(cand.to_ayah <= 26, `Surah 88 question must clamp at 88:26, got 88:${cand.to_ayah}`);
      }
      for (const m of cand.middleMutashabihat) {
        assert.ok(
          !(m.primary_surah === 88 && m.primary_ayah >= 26),
          `Mutashabihat anchor cannot sit on boundary 88:26 (${m.id})`
        );
      }
    }
  }

  // 2. Locked multi-division assembly (all 7 divisions = 98 papers)
  const counts: ExamCounts = {
    p10_b1: 12,
    p10_b2: 12,
    p10_b3: 12,
    p20_12: 12,
    p20_23: 12,
    p20_13: 12,
    p30: 26,
  };
  const preFlightOptions: PreFlightOptions = {
    ...DEFAULT_PREFLIGHT_OPTIONS,
    targetBatches: 1,
    maxReuse: 4,
    maxPerPageLimit: 8,
  };
  const lockedPlan = lockPreFlightPlan(
    buildPreFlightPlan(counts, preFlightOptions, eligibleRange)
  );

  const divisions: ExamDivision[] = [
    'p10_b1',
    'p10_b2',
    'p10_b3',
    'p20_12',
    'p20_23',
    'p20_13',
    'p30',
  ];

  const targets = divisions.flatMap((division) =>
    Array.from({ length: counts[division] }, (_, idx) => ({
      examCenterCode: `${division}_${idx + 1}`,
      examCenterName: `${division.toUpperCase()} Center ${idx + 1}`,
      markaz: 'Dhaka',
      marhala: division,
      paraGroup: division,
      decadeMode: (division === 'p30'
        ? 'all_three'
        : division === 'p10_b2' || division === 'p20_23'
          ? '11-20'
          : division === 'p10_b3'
            ? '21-30'
            : '1-10') as '1-10' | '11-20' | '21-30' | 'all_three',
      division,
    }))
  );

  // Verify unlocked call is rejected by generateLockedExamBatch
  assert.throws(
    () =>
      generateLockedExamBatch(ctx, null, counts, preFlightOptions, targets.slice(0, 1), {
        verificationPolicy: 'allow_sample',
      }),
    /PREFLIGHT_NOT_LOCKED/
  );

  const { papers } = generateLockedExamBatch(
    ctx,
    lockedPlan,
    counts,
    preFlightOptions,
    targets,
    {
      verificationPolicy: 'allow_sample',
      baseSeed: 9001,
      batchId: 'v2_full_assembly',
    }
  );

  assert.equal(papers.length, targets.length);

  // Verify invariants across all assembled papers
  const seenPairs = new Set<string>();
  const seenIdsInBatch = new Set<string>();
  const toPageSpan = (start: number, end: number) =>
    Array.from({ length: Math.max(1, end - start + 1) }, (_, k) => start + k);

  const p20Ratios: Record<'p20_12' | 'p20_23' | 'p20_13', { twoOne: number; oneTwo: number }> = {
    p20_12: { twoOne: 0, oneTwo: 0 },
    p20_23: { twoOne: 0, oneTwo: 0 },
    p20_13: { twoOne: 0, oneTwo: 0 },
  };

  for (let pIdx = 0; pIdx < papers.length; pIdx++) {
    const paper = papers[pIdx];
    const div = targets[pIdx].division!;
    const qs = paper.questions;
    assert.equal(qs.length, 3);

    // Canonical 2:16..88:26 + middle placement + length
    for (const q of qs) {
      const qId = `${q.surah_number}:${q.ayat_range_label}`;
      assert.ok(q.line_count >= 10 && q.line_count <= 12);
      assert.ok(q.surah_number >= 2 && q.surah_number <= 88);
      if (q.surah_number === 2) assert.ok(q.from_ayah >= 16);
      if (q.surah_number === 88) assert.ok(q.to_ayah <= 26);

      assert.equal(
        seenIdsInBatch.has(qId),
        false,
        `Question ${qId} repeated inside the same batch (${div})`
      );
      seenIdsInBatch.add(qId);
    }

    // Strict |page_i - page_j| >= 2 on every pair in the paper
    for (let i = 0; i < qs.length; i++) {
      for (let j = i + 1; j < qs.length; j++) {
        const pagesA = toPageSpan(qs[i].online_page, qs[i].end_online_page);
        const pagesB = toPageSpan(qs[j].online_page, qs[j].end_online_page);
        const minDiff = Math.min(
          ...pagesA.flatMap((pa) => pagesB.map((pb) => Math.abs(pa - pb)))
        );
        assert.ok(
          minDiff >= 2,
          `Page collision inside paper #${pIdx} (${div}): ${pagesA.join(',')} vs ${pagesB.join(',')} (minDiff=${minDiff})`
        );
      }
    }

    // Strict zero pair-overlap across all papers
    const ids = qs.map((q) => `${q.surah_number}:${q.ayat_range_label}`).sort();
    const pairs = [
      `${ids[0]}::${ids[1]}`,
      `${ids[0]}::${ids[2]}`,
      `${ids[1]}::${ids[2]}`,
    ];
    for (const pairKey of pairs) {
      assert.equal(
        seenPairs.has(pairKey),
        false,
        `Zero pair-overlap violated: pair ${pairKey} appeared in >1 paper`
      );
      seenPairs.add(pairKey);
    }

    // Check 20-Para 2:1 / 1:2 recipe adherence
    if (div === 'p20_12') {
      const b1Count = qs.filter((q) => q.decade === '1-10').length;
      if (b1Count === 2) p20Ratios.p20_12.twoOne++;
      else if (b1Count === 1) p20Ratios.p20_12.oneTwo++;
      else assert.fail(`Invalid p20_12 distribution: ${qs.map((q) => q.decade).join(',')}`);
    } else if (div === 'p20_23') {
      const b2Count = qs.filter((q) => q.decade === '11-20').length;
      if (b2Count === 2) p20Ratios.p20_23.twoOne++;
      else if (b2Count === 1) p20Ratios.p20_23.oneTwo++;
      else assert.fail(`Invalid p20_23 distribution: ${qs.map((q) => q.decade).join(',')}`);
    } else if (div === 'p20_13') {
      const b1Count = qs.filter((q) => q.decade === '1-10').length;
      if (b1Count === 2) p20Ratios.p20_13.twoOne++;
      else if (b1Count === 1) p20Ratios.p20_13.oneTwo++;
      else assert.fail(`Invalid p20_13 distribution: ${qs.map((q) => q.decade).join(',')}`);
    }
  }

  assert.equal(p20Ratios.p20_12.twoOne, lockedPlan.twentyParaRecipes.p20_12.twoFirstOneSecond);
  assert.equal(p20Ratios.p20_12.oneTwo, lockedPlan.twentyParaRecipes.p20_12.oneFirstTwoSecond);
  assert.equal(p20Ratios.p20_23.twoOne, lockedPlan.twentyParaRecipes.p20_23.twoFirstOneSecond);
  assert.equal(p20Ratios.p20_23.oneTwo, lockedPlan.twentyParaRecipes.p20_23.oneFirstTwoSecond);
  assert.equal(p20Ratios.p20_13.twoOne, lockedPlan.twentyParaRecipes.p20_13.twoFirstOneSecond);
  assert.equal(p20Ratios.p20_13.oneTwo, lockedPlan.twentyParaRecipes.p20_13.oneFirstTwoSecond);

  // Verify total slot conservation and per-page load balance across all 3 blocks
  const [block1, block2, block3] = lockedPlan.blocks;
  assert.equal(block1.slots + block2.slots + block3.slots, targets.length * 3);
  const avgLoads = [block1.avgPerPage, block2.avgPerPage, block3.avgPerPage];
  assert.ok(Math.max(...avgLoads) - Math.min(...avgLoads) <= 0.1);
});
