/**
 * Core Data Architecture for 15-Line Indo-Pak Mushaf, Mutashabihat,
 * Question Selection Policy v1.0, and Question History.
 */

export type DecadeId = '1-10' | '11-20' | '21-30';

export type DecadeMode = DecadeId | 'all_three';

export type PageRegion = 'start' | 'middle' | 'end';

export type MushafLineType = 'surah_header' | 'bismillah' | 'text';

export type MutashabihatType = 'same_surah' | 'different_surah' | 'alfaz_mutashabihat';

export type DifficultyLevel = 'easy' | 'medium' | 'hard';

export type QuestionRole = 'Q1_EASY' | 'Q2_MUTASHABIHAT' | 'Q3_BALANCED';

export type VerificationPolicy = 'verified_only' | 'allow_sample';

/**
 * Verified page boundary record from data/mushaf_pages_15line_verified.json
 * (online_page 1..610, print_page 2..611).
 */
export interface VerifiedMushafPageRecord {
  online_page: number;
  print_page: number;
  start_surah: number;
  start_ayah: number;
  end_surah: number;
  end_ayah: number;
  ayah_range: string;
  verification_status: string;
}

export interface VerifiedMushafPagesFile {
  edition: {
    id: string;
    name: string;
    lines_per_page: number;
    total_pages: number;
    online_page_range: [number, number];
    print_page_range: [number, number];
  };
  pages: VerifiedMushafPageRecord[];
}

/**
 * An ayah (or partial ayah) segment appearing on a specific line of a 15-line Mushaf page.
 */
export interface AyahLineSegment {
  surah_number: number;
  ayah_number: number;
  line_number?: number;
  page_number?: number;
  is_ayah_start?: boolean;
  is_ayah_end?: boolean;
  /** Optional Arabic Indo-Pak text snippet for that line or ayah */
  text_ar?: string;
  word_count?: number;
}

/**
 * One physical line (1..15) on a 15-Line Indo-Pak Mushaf page.
 */
export interface MushafLine {
  line_number: number;
  line_type: MushafLineType;
  region?: PageRegion;
  segments: AyahLineSegment[];
}

/**
 * A single 15-Line Indo-Pak Mushaf page.
 */
export interface MushafPage {
  page_number: number;
  print_page?: number;
  juz_number: number;
  decade?: DecadeId;
  verification_status?: 'verified' | 'sample' | string;
  verified?: boolean;
  is_sample?: boolean;
  line_source?: 'qul_15line' | 'manual_pdf' | string;
  lines: MushafLine[];
}

/**
 * Root dataset schema for 15-Line Indo-Pak Mushaf mapping.
 */
export interface MushafDataset {
  version: string;
  script: 'indopak-15-line';
  verified: boolean;
  is_sample?: boolean;
  source?: string;
  note?: string;
  pages: MushafPage[];
}

/**
 * A verified or sample Mutashabihat target reference.
 */
export interface MutashabihatReference {
  surah_number: number;
  ayah_number: number;
  juz_number: number;
  page_number?: number;
  print_page?: number;
  snippet_ar?: string;
  snippet_source?: 'malak_al_tawil' | 'ayah_diff' | string;
}

/**
 * A Mutashabihat entry anchored on a primary ayah with references.
 */
export interface MutashabihatEntry {
  id: string;
  primary_surah: number;
  primary_ayah: number;
  juz_number: number;
  decade: DecadeId;
  page_number?: number;
  print_page?: number;
  type: MutashabihatType;
  /** 1 (mild) to 5 (complex) */
  difficulty: 1 | 2 | 3 | 4 | 5;
  note_bn?: string;
  snippet_ar?: string;
  snippet_source?: 'malak_al_tawil' | 'ayah_diff' | string;
  verified: boolean;
  verification_status?: 'verified' | 'sample' | string;
  references: MutashabihatReference[];
}

/**
 * Root dataset schema for the Mutashabihat database.
 */
export interface MutashabihatDataset {
  version: string;
  verified: boolean;
  is_sample?: boolean;
  note?: string;
  entries: MutashabihatEntry[];
}

/**
 * Exact line-span computation result for a surah:fromAyah-toAyah range.
 */
export interface AyahRangeLineMetrics {
  surah_number: number;
  from_ayah: number;
  to_ayah: number;
  start_page: number;
  end_page: number;
  start_print_page?: number;
  end_print_page?: number;
  start_line: number;
  end_line: number;
  line_count: number;
  start_region: PageRegion;
  juz_number: number;
  decade: DecadeId;
  crosses_page: boolean;
  pages_covered: number[];
}

/**
 * Question history record used to minimize repetition across up to 3,000 generated papers.
 */
export interface QuestionHistoryRecord {
  id: string;
  /** Optional owning paper document ID for instant delete-and-reclaim tracking */
  paper_id?: string;
  /** Soft-delete flag; deleted records are excluded from active usage indexes */
  deleted?: boolean;
  exam_date: string;
  decade_mode: DecadeMode;
  resolved_decade: DecadeId;
  marhala: string;
  para_group: string;
  exam_center_code: string;
  exam_center_name: string;
  markaz: string;
  role: QuestionRole;
  surah_number: number;
  from_ayah: number;
  to_ayah: number;
  start_page: number;
  end_page: number;
  start_print_page?: number;
  end_print_page?: number;
  start_line: number;
  end_line: number;
  line_count: number;
  start_region: PageRegion;
  mutashabihat_ids: string[];
  difficulty: DifficultyLevel;
  batch_id?: string;
}
