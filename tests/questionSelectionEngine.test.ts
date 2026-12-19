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
  getDefaultMutashabihatDataset,
  getPageRegion,
  getVerifiedMushafPages,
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
  // Does not end opening phrase on dangling preposition like في / من / على
  const danglingCase =
    'أُولَٰئِكَ عَلَىٰ هُدًى فِي قُلُوبِهِم مَّرَضٌ فَزَادَهُمُ اللَّهُ مَرَضًا وَلَهُمْ عَذَابٌ أَلِيمٌ بِمَا كَانُوا يَكْذِبُونَ';
  const danglingRes = smartTrimArabicAyahsWithMeta(danglingCase, { startWords: 4, endWords: 4 });
  assert.ok(!danglingRes.openingPhrase.endsWith('فِي'));

  // Short text untouched, empty safe
  assert.equal(smartTrimArabicAyahs('بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ'), 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ');
  assert.equal(smartTrimArabicAyahs('   '), '');
});

test('Verified 610-page JSON lookup returns exact online & print pages and excludes non-verified entries', () => {
  const allPages = getVerifiedMushafPages(false);
  const strictlyVerified = getVerifiedMushafPages(true);

  assert.equal(allPages.length, 610);
  assert.equal(strictlyVerified.length, 606);

  const p1 = findVerifiedPageForVerse(1, 1);
  assert.ok(p1);
  assert.equal(p1.online_page, 1);
  assert.equal(p1.print_page, 2);

  const p610 = findVerifiedPageForVerse(114, 6);
  assert.ok(p610);
  assert.equal(p610.online_page, 610);
  assert.equal(p610.print_page, 611);

  // Page 30 has verification_status !== 'verified' so strict lookup must exclude it
  const p30Strict = findVerifiedPageForVerse(2, 195, true);
  assert.equal(p30Strict, null);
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

test('Default Mutashabihat DB (Waqar144 CC0) enforces strict same-decade references and page mapping', () => {
  const db = getDefaultMutashabihatDataset();
  assert.equal(db.verified, true);
  assert.equal(db.entries.length, 787);

  for (const entry of db.entries) {
    assert.ok(isMutashabihatStrictlyInDecade(entry, entry.decade), `Entry ${entry.id} has cross-decade reference`);
    assert.ok(entry.page_number && entry.page_number >= 1 && entry.page_number <= 610);
    assert.ok(entry.type === 'same_surah' || entry.type === 'different_surah');
  }
});
