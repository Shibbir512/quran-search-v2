/**
 * Read-only Policy v2.2 inventory audit for eligible Surah-Start (`from_ayah === 1`)
 * candidates across all 7 Markaz marhalas/divisions.
 *
 * Usage (via esbuild + node):
 *   node -e "const os=require('os'),path=require('path'),cp=require('child_process'),f=path.join(os.tmpdir(),'audit-surah-starts.cjs');require('esbuild').buildSync({entryPoints:['scripts/audit_surah_starts.ts'],bundle:true,platform:'node',format:'cjs',outfile:f});const r=cp.spawnSync(process.execPath,[f],{stdio:'inherit'});process.exit(r.status??1)"
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  createPolicyEngineContext,
  getFirstAyahLineOnPage,
  isValidQ1PageStart,
  type RangeCandidate,
} from '../utils/questionSelectionEngine';
import {
  buildAllDivisionSegments,
  isPageInRanges,
} from '../src/lib/divisionSegments';
import { DEFAULT_ELIGIBLE_RANGE } from '../src/lib/examPreFlightEngine';
import {
  paraGroupToDivisionKey,
  canonicalMutashabihatGroupId,
  type MarkazParaGroup,
} from '../utils/markazFairnessEngine';
import { getSurahOpeningPrefixMinWords } from '../utils/duplicateStartGuard';
import type { DecadeId, MushafDataset, MutashabihatDataset } from '../utils/mushafTypes';

function loadJson<T>(relPath: string): T {
  return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')) as T;
}

const mushaf = loadJson<MushafDataset>('data/mushaf_15line_full.json');
const mut = loadJson<MutashabihatDataset>('data/mutashabihat_db.json');

const ctx = createPolicyEngineContext(mushaf, mut, {
  verificationPolicy: 'verified_only',
  targetMinLines: 10,
  targetMaxLines: 12,
});

const segmentsMap = buildAllDivisionSegments(DEFAULT_ELIGIBLE_RANGE);
const pageFirstAyahLines = new Map<number, number>();
for (const p of mushaf.pages) {
  pageFirstAyahLines.set(p.page_number, getFirstAyahLineOnPage(p));
}

const MARHALAS: Array<{ mode: MarkazParaGroup; label: string; decades: DecadeId[] }> = [
  { mode: '1-10', label: 'p10_b1 (1-10)', decades: ['1-10'] },
  { mode: '11-20', label: 'p10_b2 (11-20)', decades: ['11-20'] },
  { mode: '21-30', label: 'p10_b3 (21-30*)', decades: ['21-30'] },
  { mode: 'p20_12', label: 'p20_12 (1-20)', decades: ['1-10', '11-20'] },
  { mode: 'p20_23', label: 'p20_23 (11-30*)', decades: ['11-20', '21-30'] },
  { mode: 'p20_13', label: 'p20_13 (1-10 & 21-30*)', decades: ['1-10', '21-30'] },
  { mode: 'all_three', label: 'p30 (1-30*)', decades: ['1-10', '11-20', '21-30'] },
];

function formatCand(c: RangeCandidate, slot: string): string {
  const minW = getSurahOpeningPrefixMinWords(c.surah_number);
  const ext = minW > 8 ? `[ext:${minW}w]` : '';
  const muts = c.middleMutashabihat
    .filter((m) => m.primary_ayah > c.from_ayah && m.primary_ayah < c.to_ayah)
    .map((m) => `${m.primary_surah}:${m.primary_ayah}(${canonicalMutashabihatGroupId(m).slice(0, 14)}...)`);
  return `S${c.surah_number}:1-${c.to_ayah} (p${c.metrics.start_page}, L${c.metrics.start_line}, ${c.metrics.start_region}, ${c.metrics.line_count}L, ${slot})${ext}${muts.length ? ` mut=${muts.length}` : ''}`;
}

function slotDecadesFor(mode: MarkazParaGroup): { q1: DecadeId[]; q2: DecadeId[]; q3: DecadeId[] } {
  switch (mode) {
    case '1-10':
      return { q1: ['1-10'], q2: ['1-10'], q3: ['1-10'] };
    case '11-20':
      return { q1: ['11-20'], q2: ['11-20'], q3: ['11-20'] };
    case '21-30':
      return { q1: ['21-30'], q2: ['21-30'], q3: ['21-30'] };
    case 'p20_12':
      return { q1: ['1-10'], q2: ['1-10', '11-20'], q3: ['11-20'] };
    case 'p20_23':
      return { q1: ['11-20'], q2: ['11-20', '21-30'], q3: ['21-30'] };
    case 'p20_13':
      return { q1: ['1-10'], q2: ['1-10', '21-30'], q3: ['21-30'] };
    case 'all_three':
    default:
      return { q1: ['1-10'], q2: ['11-20'], q3: ['21-30'] };
  }
}

console.log(`=== Mushaf verified: ${mushaf.verified} (${mushaf.pages.length} pages) ===\n`);

for (const m of MARHALAS) {
  const div = paraGroupToDivisionKey(m.mode);
  const seg = segmentsMap[div];
  const slotDec = slotDecadesFor(m.mode);

  const collect = (decs: DecadeId[]): RangeCandidate[] => {
    const out: RangeCandidate[] = [];
    for (const d of decs) out.push(...(ctx.candidatesByDecade.get(d) || []));
    return out;
  };

  // Q1 strict (line 1 or first ayah after header) & fallback (lines 1-5)
  const q1Strict: RangeCandidate[] = [];
  const q1Fallback: RangeCandidate[] = [];
  for (const c of collect(slotDec.q1)) {
    if (c.from_ayah !== 1) continue;
    if (c.metrics.line_count < 10 || c.metrics.line_count > 12) continue;
    if (!isPageInRanges(c.metrics.start_page, seg.q1Ranges)) continue;
    if (c.hasComplexMutashabihat) continue;
    const firstLine = pageFirstAyahLines.get(c.metrics.start_page) ?? 1;
    if (isValidQ1PageStart(c.metrics.start_line, firstLine, { allowStartRegionFallback: false })) {
      q1Strict.push(c);
    } else if (isValidQ1PageStart(c.metrics.start_line, firstLine, { allowStartRegionFallback: true })) {
      q1Fallback.push(c);
    }
  }

  // Deduplicate by surah_number for reporting distinct surahs while keeping candidate counts
  const q2StrictZone: RangeCandidate[] = [];
  const q2StartZone: RangeCandidate[] = [];
  for (const c of collect(slotDec.q2)) {
    if (c.from_ayah !== 1) continue;
    if (c.metrics.line_count < 10 || c.metrics.line_count > 12) continue;
    if (!isPageInRanges(c.metrics.start_page, seg.q2Ranges)) continue;
    const hasInteriorMut = c.middleMutashabihat.some(
      (x) => x.primary_ayah > c.from_ayah && x.primary_ayah < c.to_ayah
    );
    if (!hasInteriorMut) continue;
    if (c.metrics.start_line >= 6 && c.metrics.start_line <= 15) {
      q2StrictZone.push(c);
    } else {
      q2StartZone.push(c);
    }
  }

  const q3StrictZone: RangeCandidate[] = [];
  const q3StartZone: RangeCandidate[] = [];
  for (const c of collect(slotDec.q3)) {
    if (c.from_ayah !== 1) continue;
    if (c.metrics.line_count < 10 || c.metrics.line_count > 12) continue;
    if (!isPageInRanges(c.metrics.start_page, seg.q3Ranges)) continue;
    const hasInteriorMut = c.middleMutashabihat.some(
      (x) => x.primary_ayah > c.from_ayah && x.primary_ayah < c.to_ayah
    );
    if (!hasInteriorMut) continue;
    if (c.metrics.start_line >= 6 && c.metrics.start_line <= 15) {
      q3StrictZone.push(c);
    } else {
      q3StartZone.push(c);
    }
  }

  const distinctSurahsStrict = new Set([
    ...q1Strict.map((c) => c.surah_number),
    ...q2StrictZone.map((c) => c.surah_number),
    ...q3StrictZone.map((c) => c.surah_number),
  ]);
  const distinctSurahsWithFallback = new Set([
    ...distinctSurahsStrict,
    ...q1Fallback.map((c) => c.surah_number),
    ...q2StartZone.map((c) => c.surah_number),
    ...q3StartZone.map((c) => c.surah_number),
  ]);

  const collidingSurahs = Array.from(distinctSurahsWithFallback).filter(
    (s) => getSurahOpeningPrefixMinWords(s) > 8
  );

  console.log(`--- ${m.label} ---`);
  console.log(
    `  Q1: strict=${q1Strict.length} (${new Set(q1Strict.map((c) => c.surah_number)).size} surahs), fallback(L1-5)=${q1Fallback.length} (${new Set(q1Fallback.map((c) => c.surah_number)).size} surahs)`
  );
  console.log(
    `  Q2: L6-15=${q2StrictZone.length} (${new Set(q2StrictZone.map((c) => c.surah_number)).size} surahs), L1-5=${q2StartZone.length} (${new Set(q2StartZone.map((c) => c.surah_number)).size} surahs)`
  );
  console.log(
    `  Q3: L6-15=${q3StrictZone.length} (${new Set(q3StrictZone.map((c) => c.surah_number)).size} surahs), L1-5=${q3StartZone.length} (${new Set(q3StartZone.map((c) => c.surah_number)).size} surahs)`
  );
  console.log(
    `  Total distinct surahs: strict=${distinctSurahsStrict.size}, withL1-5=${distinctSurahsWithFallback.size} | Colliding(8w)=${JSON.stringify(collidingSurahs)}`
  );

  const uniqBySurah = (list: RangeCandidate[]) => {
    const seen = new Set<number>();
    const out: RangeCandidate[] = [];
    for (const c of list) {
      if (seen.has(c.surah_number)) continue;
      seen.add(c.surah_number);
      out.push(c);
    }
    return out;
  };

  for (const c of uniqBySurah(q1Strict)) console.log(`    Q1-strict:   ${formatCand(c, 'Q1')}`);
  for (const c of uniqBySurah(q1Fallback)) console.log(`    Q1-fallback: ${formatCand(c, 'Q1')}`);
  for (const c of uniqBySurah(q2StrictZone)) console.log(`    Q2-L6-15:    ${formatCand(c, 'Q2')}`);
  for (const c of uniqBySurah(q2StartZone)) console.log(`    Q2-L1-5:     ${formatCand(c, 'Q2')}`);
  for (const c of uniqBySurah(q3StrictZone)) console.log(`    Q3-L6-15:    ${formatCand(c, 'Q3')}`);
  for (const c of uniqBySurah(q3StartZone)) console.log(`    Q3-L1-5:     ${formatCand(c, 'Q3')}`);
  console.log('');
}
