import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  writeBatch,
  Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  CustomQuestion,
  CustomQuestionCategory,
  SavedQuestionPaper,
} from '../types';

export const QUESTION_PAPERS_COLLECTION = 'questionPapers';
export const CUSTOM_QUESTIONS_COLLECTION = 'customQuestions';

// Mirror validation boundaries from firebase-blueprint.json
export const LIMITS = {
  marhala: 80,
  paraGroup: 80,
  markaz: 160,
  madrasa: 240,
  madrasaName: 240,
  examTitle: 160,
  quranQuestions: 25,
  tajweedQuestionIds: 40,
  duaMasalaQuestionIds: 40,
  tajweedSnapshot: 40,
  duaMasalaSnapshot: 40,
  customQuestionText: 500,
};

const clampStr = (val: string, max: number): string => val.trim().slice(0, max);

const toDateSafe = (val: unknown): Date => {
  if (val instanceof Timestamp) return val.toDate();
  if (val instanceof Date) return val;
  if (typeof val === 'string' || typeof val === 'number') {
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
};

export const mapDocToPaper = (id: string, data: Record<string, any>): SavedQuestionPaper => ({
  id,
  ownerId: data.ownerId,
  marhala: String(data.marhala || ''),
  paraGroup: String(data.paraGroup || ''),
  markaz: String(data.markaz || ''),
  madrasa: String(data.madrasa || ''),
  madrasaName: String(data.madrasaName || data.madrasa || ''),
  examTitle: String(data.examTitle || ''),
  quranQuestions: Array.isArray(data.quranQuestions) ? data.quranQuestions : [],
  tajweedQuestionIds: Array.isArray(data.tajweedQuestionIds) ? data.tajweedQuestionIds : [],
  duaMasalaQuestionIds: Array.isArray(data.duaMasalaQuestionIds) ? data.duaMasalaQuestionIds : [],
  tajweedSnapshot: Array.isArray(data.tajweedSnapshot) ? data.tajweedSnapshot : [],
  duaMasalaSnapshot: Array.isArray(data.duaMasalaSnapshot) ? data.duaMasalaSnapshot : [],
  createdAt: toDateSafe(data.createdAt),
  updatedAt: toDateSafe(data.updatedAt || data.createdAt),
});

export const mapDocToCustomQuestion = (id: string, data: Record<string, any>): CustomQuestion => ({
  id,
  ownerId: String(data.ownerId || ''),
  category: (data.category as CustomQuestionCategory) || 'tajweed',
  text: String(data.text || ''),
  createdAt: toDateSafe(data.createdAt),
  updatedAt: toDateSafe(data.updatedAt || data.createdAt),
});

export type PaperInput = Omit<SavedQuestionPaper, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

const sanitizePaperPayload = (paper: PaperInput) => ({
  marhala: clampStr(paper.marhala, LIMITS.marhala),
  paraGroup: clampStr(paper.paraGroup, LIMITS.paraGroup),
  markaz: clampStr(paper.markaz, LIMITS.markaz),
  madrasa: clampStr(paper.madrasa, LIMITS.madrasa),
  madrasaName: clampStr(paper.madrasaName || paper.madrasa, LIMITS.madrasaName),
  examTitle: clampStr(paper.examTitle || '', LIMITS.examTitle),
  quranQuestions: paper.quranQuestions.slice(0, LIMITS.quranQuestions).map((q, idx) => ({
    id: Number.isFinite(q.id) ? q.id : idx + 1,
    surah: q.surah.trim().slice(0, 60),
    ayat: q.ayat.trim().slice(0, 80),
    page: q.page.trim().slice(0, 40),
    text: q.text.trim().slice(0, 6000),
  })),
  tajweedQuestionIds: paper.tajweedQuestionIds.slice(0, LIMITS.tajweedQuestionIds).map((id) => String(id).slice(0, 128)),
  duaMasalaQuestionIds: paper.duaMasalaQuestionIds.slice(0, LIMITS.duaMasalaQuestionIds).map((id) => String(id).slice(0, 128)),
  tajweedSnapshot: paper.tajweedSnapshot.slice(0, LIMITS.tajweedSnapshot).map((item) => ({
    id: String(item.id).slice(0, 128),
    text: String(item.text).trim().slice(0, LIMITS.customQuestionText),
  })),
  duaMasalaSnapshot: paper.duaMasalaSnapshot.slice(0, LIMITS.duaMasalaSnapshot).map((item) => ({
    id: String(item.id).slice(0, 128),
    type: item.type === 'দোয়া' ? 'দোয়া' : 'মাসআলা',
    text: String(item.text).trim().slice(0, LIMITS.customQuestionText),
  })),
});

export async function createQuestionPaper(ownerId: string, paper: PaperInput): Promise<string> {
  try {
    const payload = {
      ownerId,
      ...sanitizePaperPayload(paper),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const docRef = await addDoc(collection(db, QUESTION_PAPERS_COLLECTION), payload);
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, QUESTION_PAPERS_COLLECTION);
  }
}

export async function updateQuestionPaper(paperId: string, paper: PaperInput): Promise<void> {
  const path = `${QUESTION_PAPERS_COLLECTION}/${paperId}`;
  try {
    const payload = {
      ...sanitizePaperPayload(paper),
      updatedAt: serverTimestamp(),
    };
    await updateDoc(doc(db, QUESTION_PAPERS_COLLECTION, paperId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteQuestionPaper(paperId: string): Promise<void> {
  const path = `${QUESTION_PAPERS_COLLECTION}/${paperId}`;
  try {
    await deleteDoc(doc(db, QUESTION_PAPERS_COLLECTION, paperId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function migrateLocalPapersToCloud(
  ownerId: string,
  papers: PaperInput[]
): Promise<number> {
  if (papers.length === 0) return 0;
  try {
    const batch = writeBatch(db);
    const colRef = collection(db, QUESTION_PAPERS_COLLECTION);
    const subset = papers.slice(0, 25);
    subset.forEach((paper) => {
      const ref = doc(colRef);
      batch.set(ref, {
        ownerId,
        ...sanitizePaperPayload(paper),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
    return subset.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, QUESTION_PAPERS_COLLECTION);
  }
}

export async function createCustomQuestion(
  ownerId: string,
  category: CustomQuestionCategory,
  text: string
): Promise<string> {
  try {
    const cleanText = clampStr(text, LIMITS.customQuestionText);
    if (!cleanText) {
      throw new Error('প্রশ্নের টেক্সট খালি রাখা যাবে না।');
    }
    const ref = await addDoc(collection(db, CUSTOM_QUESTIONS_COLLECTION), {
      ownerId,
      category,
      text: cleanText,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, CUSTOM_QUESTIONS_COLLECTION);
  }
}

export async function updateCustomQuestion(
  questionId: string,
  category: CustomQuestionCategory,
  text: string
): Promise<void> {
  const path = `${CUSTOM_QUESTIONS_COLLECTION}/${questionId}`;
  try {
    const cleanText = clampStr(text, LIMITS.customQuestionText);
    if (!cleanText) {
      throw new Error('প্রশ্নের টেক্সট খালি রাখা যাবে না।');
    }
    await updateDoc(doc(db, CUSTOM_QUESTIONS_COLLECTION, questionId), {
      category,
      text: cleanText,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCustomQuestion(questionId: string): Promise<void> {
  const path = `${CUSTOM_QUESTIONS_COLLECTION}/${questionId}`;
  try {
    await deleteDoc(doc(db, CUSTOM_QUESTIONS_COLLECTION, questionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
