import type { ReactElement } from 'react';

export type AppView = 'list' | 'add' | 'edit' | 'print' | 'bank' | 'bulk';

export interface NavItem {
  id: AppView;
  name: string;
  icon: ReactElement;
}

export interface QuranQuestion {
  id: number;
  surah: string;
  ayat: string;
  page: string;
  text: string;
  /** Policy v2.2 metadata persisted inside quranQuestions map (no firestore.rules change needed) */
  onlinePage?: number;
  startLine?: number;
  batchId?: string;
  mutashabihatIds?: string[];
}

export interface TajweedSnapshotItem {
  id: string;
  text: string;
}

export interface DuaMasalaSnapshotItem {
  id: string;
  type: 'দোয়া' | 'মাসআলা';
  text: string;
}

export type CustomQuestionCategory = 'tajweed' | 'dua' | 'masala';

export interface CustomQuestion {
  id: string;
  ownerId: string;
  category: CustomQuestionCategory;
  text: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface SavedQuestionPaper {
  id: string;
  ownerId?: string;
  marhala: string;
  paraGroup: string;
  markaz: string;
  madrasa: string;
  madrasaName: string;
  examTitle: string;
  quranQuestions: QuranQuestion[];
  tajweedQuestionIds: string[];
  duaMasalaQuestionIds: string[];
  tajweedSnapshot: TajweedSnapshotItem[];
  duaMasalaSnapshot: DuaMasalaSnapshotItem[];
  createdAt: Date;
  updatedAt: Date;
}

export type {
  DecadeId,
  DecadeMode,
  PageRegion,
  MushafLineType,
  MutashabihatType,
  DifficultyLevel,
  QuestionRole,
  VerificationPolicy,
  AyahLineSegment,
  MushafLine,
  MushafPage,
  MushafDataset,
  MutashabihatReference,
  MutashabihatEntry,
  MutashabihatDataset,
  AyahRangeLineMetrics,
  QuestionHistoryRecord,
} from './utils/mushafTypes';
