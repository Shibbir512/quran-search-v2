import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { smartTrimForExamPaper } from '../../utils/arabicTrim';
import { createPolicyEngineContext, type SelectedExamPaper } from '../../utils/questionSelectionEngine';
import {
  SPOILER_FLOOR_WARNING_BN,
  auditMarkazPaper,
  generateMarkazBatch,
} from '../../utils/markazFairnessEngine';
import { emptyUsageStats } from '../../utils/questionUsageStatsStore';
import type { MushafDataset, MutashabihatDataset, MutashabihatEntry } from '../../utils/mushafTypes';

function loadJson<T>(relPath: string): T {
  return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')) as T;
}

function makeBasePaper(mut2: MutashabihatEntry, mut3: MutashabihatEntry): SelectedExamPaper {
  return {
    decade_mode: 'all_three' as const,
    division: 'p30' as const,
    questions: [
      {
        role: 'Q1_EASY' as const,
        surah_number: 2,
        from_ayah: 16,
        to_ayah: 24,
        ayat_range_label: '16-24',
        online_page: 10,
        end_online_page: 11,
        start_line: 1,
        end_line: 11,
        line_count: 11,
        start_region: 'start' as const,
        juz_number: 1,
        decade: '1-10' as const,
        crosses_page: true,
        difficulty: 'easy' as const,
        mutashabihat: [],
        verification_status: 'sample' as const,
      },
      {
        role: 'Q2_MUTASHABIHAT' as const,
        surah_number: 12,
        from_ayah: 10,
        to_ayah: 20,
        ayat_range_label: '10-20',
        online_page: 250,
        end_online_page: 251,
        start_line: 6,
        end_line: 1,
        line_count: 11,
        start_region: 'middle' as const,
        juz_number: 12,
        decade: '11-20' as const,
        crosses_page: true,
        difficulty: 'medium' as const,
        mutashabihat: [mut2],
        verification_status: 'sample' as const,
      },
      {
        role: 'Q3_BALANCED' as const,
        surah_number: 39,
        from_ayah: 15,
        to_ayah: 25,
        ayat_range_label: '15-25',
        online_page: 460,
        end_online_page: 461,
        start_line: 11,
        end_line: 6,
        line_count: 11,
        start_region: 'end' as const,
        juz_number: 23,
        decade: '21-30' as const,
        crosses_page: true,
        difficulty: 'hard' as const,
        mutashabihat: [mut3],
        verification_status: 'sample' as const,
      },
    ],
    region_diversity_count: 3,
    regions_used: ['start' as const, 'middle' as const, 'end' as const],
    difficulty_profile: ['easy' as const, 'medium' as const, 'hard' as const],
    verification_policy: 'allow_sample' as const,
    warnings: [],
    history_records: [],
  };
}

describe('C4: Safe snippet_ar Population & Spoiler Guard Activation', () => {
  it('1) mutashabihat_db.json has 100% non-empty snippet_ar coverage with valid sources', () => {
    const db = loadJson<MutashabihatDataset & { stats?: { snippet_coverage?: Record<string, number> } }>(
      'data/mutashabihat_db.json'
    );
    expect(db.entries.length).toBeGreaterThan(0);

    let malakCount = 0;
    let diffCount = 0;
    let missingCount = 0;

    for (const entry of db.entries) {
      const snip = (entry.snippet_ar || '').trim();
      if (!snip) {
        missingCount++;
      }
      if ((entry as { snippet_source?: string }).snippet_source === 'malak_al_tawil') {
        malakCount++;
      } else if ((entry as { snippet_source?: string }).snippet_source === 'ayah_diff') {
        diffCount++;
      }
      for (const ref of entry.references || []) {
        expect(Boolean(ref.snippet_ar && ref.snippet_ar.trim().length > 0)).toBe(true);
      }
    }

    expect(missingCount).toBe(0);
    expect(malakCount).toBeGreaterThan(0);
    expect(diffCount).toBeGreaterThan(0);
    expect(malakCount + diffCount).toBe(db.entries.length);
  });

  it('2) spoiler guard hides snippet_ar in the 8+6 window, keeps >=4-word floor, and forbids dangling closing-start particles', () => {
    // A. Spoiler sits inside words 6-8 of opening -> trims back to >=4 words and hides it
    const textOpenSpoiler =
      'وَإِذْ قُلْنَا لِلْمَلَائِكَةِ اسْجُدُوا لِآدَمَ فَسَجَدُوا إِلَّا إِبْلِيسَ أَبَىٰ وَاسْتَكْبَرَ وَكَانَ مِنَ الْكَافِرِينَ وَقُلْنَا يَا آدَمُ اسْكُنْ أَنتَ وَزَوْجُكَ الْجَنَّةَ وَكُلَا مِنْهَا رَغَدًا حَيْثُ شِئْتُمَا';
    const openRes = smartTrimForExamPaper(textOpenSpoiler, {
      forbiddenMutashabihatPhrases: ['فَسَجَدُوا إِلَّا إِبْلِيسَ'],
    });
    expect(openRes.wasTrimmed).toBe(true);
    expect(openRes.spoilerGuarded).toBe(true);
    expect(openRes.openingPhrase.split(/\s+/).length).toBeGreaterThanOrEqual(4);
    expect(openRes.openingPhrase).not.toContain('إِبْلِيسَ');
    expect(openRes.spoilerConflict).toBe(false);

    // B. Spoiler sits inside words 1-3 of opening -> hits 4-word minimum floor -> keeps >=4 words & sets spoilerConflict
    const floorRes = smartTrimForExamPaper(textOpenSpoiler, {
      forbiddenMutashabihatPhrases: ['وَإِذْ قُلْنَا لِلْمَلَائِكَةِ'],
    });
    expect(floorRes.wasTrimmed).toBe(true);
    expect(floorRes.openingPhrase.split(/\s+/).length).toBeGreaterThanOrEqual(4);
    expect(floorRes.spoilerConflict).toBe(true);

    // C. Spoiler sits in closing window immediately before a dangling particle -> never starts closing with من/عن/في/على/إلى/حتى/ثم
    const closingSpoilerText =
      'وَقَالُوا الْحَمْدُ لِلَّهِ الَّذِي صَدَقَنَا وَعْدَهُ وَأَوْرَثَنَا الْأَرْضَ نَتَبَوَّأُ مِنْهَا حَيْثُ نَشَاءُ فَنِعْمَ أَجْرُ الْعَامِلِينَ مِنْ كُلِّ مَكَانٍ بَعِيدٍ قَرِيبٍ جَمِيلٍ';
    const closingRes = smartTrimForExamPaper(closingSpoilerText, {
      forbiddenMutashabihatPhrases: ['أَجْرُ الْعَامِلِينَ'],
    });
    expect(closingRes.wasTrimmed).toBe(true);
    const firstClosing = closingRes.closingPhrase.split(' ')[0];
    expect(firstClosing).not.toBe('مِنْ');
    expect(firstClosing).not.toBe('فِي');
    expect(firstClosing).not.toBe('عَنْ');
    expect(firstClosing).not.toBe('عَلَى');
    expect(firstClosing).not.toBe('ثُمَّ');
    expect(closingRes.closingPhrase.split(/\s+/).length).toBeGreaterThanOrEqual(4);
  });

  it('3) missing snippet_ar produces RED while floor/boundary conflict produces YELLOW (not RED)', () => {
    const missingMut: MutashabihatEntry = {
      id: 'mut_missing_snip',
      primary_surah: 12,
      primary_ayah: 15,
      juz_number: 12,
      decade: '11-20',
      type: 'different_surah',
      difficulty: 3,
      verified: true,
      references: [{ surah_number: 15, ayah_number: 20, juz_number: 14 }],
    };
    const validMut: MutashabihatEntry = {
      id: 'mut_valid_snip',
      primary_surah: 39,
      primary_ayah: 20,
      juz_number: 23,
      decade: '21-30',
      type: 'different_surah',
      difficulty: 4,
      snippet_ar: 'لَهُم غُرَفٌ مِن فَوْقِهَا',
      verified: true,
      references: [
        {
          surah_number: 40,
          ayah_number: 12,
          juz_number: 24,
          snippet_ar: 'لَهُم غُرَفٌ مِن فَوْقِهَا',
        },
      ],
    };

    const redAudit = auditMarkazPaper(
      makeBasePaper(missingMut, validMut),
      emptyUsageStats(),
      new Set(),
      new Set(),
      1,
      { division: 'p30' }
    );
    expect(redAudit.status).toBe('red');
    expect(redAudit.hardErrors.some((e) => e.includes('snippet_ar'))).toBe(true);

    const validMut2: MutashabihatEntry = {
      ...validMut,
      id: 'mut_valid_snip_2',
      primary_surah: 12,
      primary_ayah: 15,
      juz_number: 12,
      decade: '11-20',
      difficulty: 3,
      references: [{ surah_number: 15, ayah_number: 20, juz_number: 14, snippet_ar: 'فَأَوْحَيْنَا إِلَيْهِ' }],
    };
    const yellowAudit = auditMarkazPaper(
      makeBasePaper(validMut2, validMut),
      emptyUsageStats(),
      new Set(),
      new Set(),
      1,
      { division: 'p30', spoilerConflict: true }
    );
    expect(yellowAudit.status).toBe('yellow');
    expect(yellowAudit.hardErrors).toHaveLength(0);
    expect(yellowAudit.softWarnings).toContain(SPOILER_FLOOR_WARNING_BN);
  });

  it('4) existing pool capacities (p30=100, 1-10=30, 11-20=35) stay at 0 RED with populated snippet_ar DB', () => {
    const mushaf = loadJson<MushafDataset>('data/mushaf_15line_full.json');
    const mut = loadJson<MutashabihatDataset>('data/mutashabihat_db.json');
    const ctx = createPolicyEngineContext(mushaf, mut, {
      verificationPolicy: 'allow_sample',
      targetMinLines: 10,
      targetMaxLines: 12,
    });

    const pools = [
      { paraGroup: 'all_three' as const, setCount: 100 },
      { paraGroup: '1-10' as const, setCount: 30 },
      { paraGroup: '11-20' as const, setCount: 35 },
    ];

    for (const p of pools) {
      const res = generateMarkazBatch(
        ctx,
        {
          markazCode: `C4-${p.paraGroup}`,
          markazName: `C4 Test ${p.paraGroup}`,
          markazZone: 'নরসিংদী সদর',
          paraGroup: p.paraGroup,
          setCount: p.setCount,
          verificationPolicy: 'allow_sample',
        },
        emptyUsageStats()
      );
      expect(res.papers.length).toBe(p.setCount);
      expect(res.auditScorecard.redCount).toBe(0);
    }
  });
});
