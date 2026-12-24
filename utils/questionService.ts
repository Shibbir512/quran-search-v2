import {
  collection,
  doc,
  documentId,
  addDoc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  startAfter,
  limit as fbLimit,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  writeBatch,
  Timestamp,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import firebaseConfig from '../firebase-applet-config.json';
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
  quranQuestions: paper.quranQuestions.slice(0, LIMITS.quranQuestions).map((q, idx) => {
    const cleanMutIds = Array.isArray(q.mutashabihatIds)
      ? Array.from(
          new Set(q.mutashabihatIds.map((m) => String(m).trim().slice(0, 128)).filter(Boolean))
        ).slice(0, 20)
      : [];
    const cleanBatchId = q.batchId ? String(q.batchId).trim().slice(0, 128) : '';
    return {
      id: Number.isFinite(q.id) ? q.id : idx + 1,
      surah: q.surah.trim().slice(0, 60),
      ayat: q.ayat.trim().slice(0, 80),
      page: q.page.trim().slice(0, 40),
      text: q.text.trim().slice(0, 6000),
      ...(typeof q.onlinePage === 'number' && Number.isFinite(q.onlinePage) && q.onlinePage > 0
        ? { onlinePage: Math.min(1000, Math.max(1, Math.floor(q.onlinePage))) }
        : {}),
      ...(typeof q.startLine === 'number' && Number.isFinite(q.startLine) && q.startLine >= 1
        ? { startLine: Math.min(100, Math.max(1, Math.floor(q.startLine))) }
        : {}),
      ...(cleanBatchId ? { batchId: cleanBatchId } : {}),
      ...(cleanMutIds.length > 0 ? { mutashabihatIds: cleanMutIds } : {}),
    };
  }),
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
  const sanitized = sanitizePaperPayload(paper);
  try {
    const payload = {
      ownerId,
      ...sanitized,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const docRef = await addDoc(collection(db, QUESTION_PAPERS_COLLECTION), payload);
    return docRef.id;
  } catch (error) {
    const errorCode = String((error as { code?: string })?.code || 'unknown');
    const errorMessage =
      error instanceof Error ? error.message : String(error || 'Unknown create error');
    const currentUser = auth.currentUser;
    const authUidMatchesOwner = Boolean(currentUser && currentUser.uid === ownerId);
    let emailVerifiedClaim: boolean | 'unknown' = 'unknown';
    if (currentUser) {
      try {
        const tokenRes = await currentUser.getIdTokenResult(false);
        emailVerifiedClaim = tokenRes?.claims?.email_verified === true;
      } catch {
        emailVerifiedClaim = 'unknown';
      }
    }
    const diag = diagnosePaperRulePredicates('auto_id_placeholder', ownerId, sanitized);
    console.error('Single Save Failed Diagnostic:', {
      isValidId: 'auto',
      authUidMatchesOwner,
      emailVerifiedClaim,
      failingPredicates: diag.failingPredicates,
      errorCode,
      errorMessage,
    });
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

export async function deleteQuestionPapersBatch(
  paperIds: string[],
  onProgress?: (deleted: number, total: number) => void
): Promise<number> {
  const uniqueIds = Array.from(new Set(paperIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  const CHUNK_SIZE = 400; // Stay safely under Firestore's 500 writes/batch limit
  let deleted = 0;

  try {
    for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
      const slice = uniqueIds.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const id of slice) {
        batch.delete(doc(db, QUESTION_PAPERS_COLLECTION, id));
      }
      await batch.commit();
      deleted += slice.length;
      onProgress?.(deleted, uniqueIds.length);
    }
    return deleted;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, QUESTION_PAPERS_COLLECTION);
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

export interface BulkSaveItem {
  docId: string;
  paper: PaperInput;
}

export interface BulkSaveProgress {
  total: number;
  committedCount: number;
  failedCount: number;
  currentChunk: number;
  totalChunks: number;
  committedDocIds: string[];
  errors: Array<{ chunkIndex: number; startIdx: number; endIdx: number; error: string }>;
}

const VALID_DOC_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;

const codePointLen = (val: unknown): number => [...String(val ?? '')].length;

/**
 * PII-free local predicate checker mirroring firestore.rules `questionPapers` `create`.
 * Never logs raw text, Arabic/Bengali strings, emails, UIDs, or auth tokens.
 */
function diagnosePaperRulePredicates(
  docId: string,
  ownerId: string,
  sanitized: ReturnType<typeof sanitizePaperPayload>
): { isValidId: boolean; docIdLength: number; failingPredicates: string[] } {
  const docIdLength = codePointLen(docId);
  const validId =
    typeof docId === 'string' &&
    docIdLength >= 1 &&
    docIdLength <= 128 &&
    VALID_DOC_ID_REGEX.test(docId);

  const failing: string[] = [];
  if (!validId) failing.push(`paperId (string, cpLen=${docIdLength}, limit=1..128 ^[a-zA-Z0-9_-]+$)`);

  const checkStr = (name: string, val: unknown, min: number, max: number) => {
    const len = codePointLen(val);
    if (typeof val !== 'string' || len < min || len > max) {
      failing.push(`${name} (${typeof val}, cpLen=${len}, limit=${min}..${max})`);
    }
  };

  checkStr('ownerId', ownerId, 1, 128);
  if (typeof ownerId === 'string' && !VALID_DOC_ID_REGEX.test(ownerId)) {
    failing.push(`ownerId (string, regex=^[a-zA-Z0-9_-]+$)`);
  }
  checkStr('marhala', sanitized.marhala, 1, 80);
  checkStr('paraGroup', sanitized.paraGroup, 1, 80);
  checkStr('markaz', sanitized.markaz, 1, 160);
  checkStr('madrasa', sanitized.madrasa, 1, 240);
  checkStr('madrasaName', sanitized.madrasaName, 1, 240);
  checkStr('examTitle', sanitized.examTitle, 0, 160);

  if (!Array.isArray(sanitized.quranQuestions) || sanitized.quranQuestions.length > 25) {
    failing.push(
      `quranQuestions (${typeof sanitized.quranQuestions}, len=${Array.isArray(sanitized.quranQuestions) ? sanitized.quranQuestions.length : -1}, limit=<=25)`
    );
  } else {
    const reqQ = ['id', 'surah', 'ayat', 'page', 'text'];
    const allowQ = [...reqQ, 'onlinePage', 'startLine', 'batchId', 'mutashabihatIds'];
    sanitized.quranQuestions.slice(0, 3).forEach((q, idx) => {
      const keys = Object.keys(q);
      const missing = reqQ.filter((k) => !(k in q));
      const extra = keys.filter((k) => !allowQ.includes(k));
      if (missing.length) failing.push(`quranQuestions[${idx}].missingKeys (count=${missing.length})`);
      if (extra.length) failing.push(`quranQuestions[${idx}].extraKeys (count=${extra.length})`);
      if (typeof q.id !== 'number' || !Number.isFinite(q.id)) {
        failing.push(`quranQuestions[${idx}].id (${typeof q.id}, limit=number)`);
      }
      checkStr(`quranQuestions[${idx}].surah`, q.surah, 0, 60);
      checkStr(`quranQuestions[${idx}].ayat`, q.ayat, 0, 80);
      checkStr(`quranQuestions[${idx}].page`, q.page, 0, 40);
      checkStr(`quranQuestions[${idx}].text`, q.text, 0, 6000);
      if ('onlinePage' in q && (!Number.isInteger(q.onlinePage) || (q.onlinePage as number) < 1 || (q.onlinePage as number) > 1000)) {
        failing.push(`quranQuestions[${idx}].onlinePage (${typeof q.onlinePage}, limit=int 1..1000)`);
      }
      if ('startLine' in q && (!Number.isInteger(q.startLine) || (q.startLine as number) < 1 || (q.startLine as number) > 100)) {
        failing.push(`quranQuestions[${idx}].startLine (${typeof q.startLine}, limit=int 1..100)`);
      }
      if ('batchId' in q) checkStr(`quranQuestions[${idx}].batchId`, q.batchId, 0, 128);
      if ('mutashabihatIds' in q) {
        const mids = q.mutashabihatIds;
        if (!Array.isArray(mids) || mids.length > 20) {
          failing.push(`quranQuestions[${idx}].mutashabihatIds (${typeof mids}, len=${Array.isArray(mids) ? mids.length : -1}, limit=<=20)`);
        } else if (mids.length > 0) {
          checkStr(`quranQuestions[${idx}].mutashabihatIds[0]`, mids[0], 1, 128);
        }
      }
    });
  }

  if (sanitized.tajweedQuestionIds.length > 40) {
    failing.push(`tajweedQuestionIds (array, len=${sanitized.tajweedQuestionIds.length}, limit=<=40)`);
  }
  sanitized.tajweedQuestionIds.slice(0, 2).forEach((s, i) => checkStr(`tajweedQuestionIds[${i}]`, s, 0, 128));

  if (sanitized.duaMasalaQuestionIds.length > 40) {
    failing.push(`duaMasalaQuestionIds (array, len=${sanitized.duaMasalaQuestionIds.length}, limit=<=40)`);
  }
  sanitized.duaMasalaQuestionIds.slice(0, 2).forEach((s, i) => checkStr(`duaMasalaQuestionIds[${i}]`, s, 0, 128));

  if (sanitized.tajweedSnapshot.length > 40) {
    failing.push(`tajweedSnapshot (array, len=${sanitized.tajweedSnapshot.length}, limit=<=40)`);
  }
  sanitized.tajweedSnapshot.slice(0, 2).forEach((it, i) => {
    checkStr(`tajweedSnapshot[${i}].id`, it.id, 0, 128);
    checkStr(`tajweedSnapshot[${i}].text`, it.text, 0, 500);
  });

  if (sanitized.duaMasalaSnapshot.length > 40) {
    failing.push(`duaMasalaSnapshot (array, len=${sanitized.duaMasalaSnapshot.length}, limit=<=40)`);
  }
  sanitized.duaMasalaSnapshot.slice(0, 2).forEach((it, i) => {
    checkStr(`duaMasalaSnapshot[${i}].id`, it.id, 0, 128);
    checkStr(`duaMasalaSnapshot[${i}].text`, it.text, 0, 500);
    if (it.type !== 'দোয়া' && it.type !== 'মাসআলা') {
      failing.push(`duaMasalaSnapshot[${i}].type (${typeof it.type}, limit=enum দোয়া|মাসআলা)`);
    }
  });

  return { isValidId: validId, docIdLength, failingPredicates: failing };
}

/**
 * Normalizes a deterministic Firestore document ID to satisfy firestore.rules isValidId().
 * When ownerId is provided, prepends a sanitized 8-char owner prefix (u<uid8>_) to avoid cross-user collisions.
 */
export function makeDeterministicPaperId(
  batchId: string,
  index: number,
  centerCode: string,
  ownerId?: string
): string {
  const cleanOwner = ownerId ? ownerId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) : '';
  const ownerPrefix = cleanOwner ? `u${cleanOwner}_` : '';
  const cleanBatch = batchId.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 48);
  const cleanCode = centerCode.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 32) || 'c';
  const raw = `${ownerPrefix}${cleanBatch}_${String(index + 1).padStart(4, '0')}_${cleanCode}`.slice(0, 120);
  return VALID_DOC_ID_REGEX.test(raw) ? raw : `${ownerPrefix}batch_${Date.now()}_${index + 1}`;
}

/**
 * Pure crash-safe resume filter: checks each deterministic docId and separates
 * already-existing Firestore docs from missing ones so re-running an interrupted
 * batch never creates duplicates or attempts to overwrite another owner's doc.
 */
function isPermissionDeniedError(err: unknown): boolean {
  const code = String((err as { code?: string })?.code || '').toLowerCase();
  const msg = String(err instanceof Error ? err.message : err || '').toLowerCase();
  return code.includes('permission-denied') || msg.includes('permission_denied') || msg.includes('permission denied');
}

export async function skipExistingDocIds<T extends { docId: string }>(
  itemsToCheck: T[],
  existsFn: (docId: string) => Promise<boolean>
): Promise<{ alreadyThere: string[]; missing: T[] }> {
  const checks = await Promise.all(
    itemsToCheck.map(async (item) => {
      try {
        const exists = await existsFn(item.docId);
        return { item, exists };
      } catch (err) {
        // Now that allow get permits resource == null, PERMISSION_DENIED means a real
        // cross-owner ID collision or rules denial — halt instead of letting batch.set() hit update.
        if (isPermissionDeniedError(err)) {
          throw new Error(
            `ডকুমেন্ট আইডি (${item.docId}) যাচাইয়ের অনুমতি নেই (PERMISSION_DENIED) — সম্ভবত অন্য অ্যাকাউন্টের সাথে আইডি কনফ্লিক্ট বা Firestore Rules সমস্যা। সেভ স্থগিত করা হয়েছে।`
          );
        }
        throw new Error(
          `নেটওয়ার্ক ত্রুটির কারণে ডকুমেন্ট (${item.docId}) যাচাই করা যায়নি — সেভ স্থগিত করা হয়েছে। পুনরায় চেষ্টা করুন।`
        );
      }
    })
  );
  const alreadyThere: string[] = [];
  const missing: T[] = [];
  checks.forEach(({ item, exists }) => {
    if (exists) alreadyThere.push(item.docId);
    else missing.push(item);
  });
  return { alreadyThere, missing };
}

/**
 * Saves up to 3,000+ question papers in safe Firestore writeBatch chunks (50-100 docs per chunk),
 * skipping already-committed or already-existing deterministic docIds for crash-safe resume.
 */
export async function saveQuestionPapersBatchChunked(
  ownerId: string,
  items: BulkSaveItem[],
  options: {
    chunkSize?: number;
    alreadyCommittedDocIds?: Set<string>;
    maxRetries?: number;
    alwaysCheckExisting?: boolean;
    shouldStop?: () => boolean;
    onChunkCommitted?: (
      chunkDocIds: string[],
      progress: BulkSaveProgress
    ) => Promise<void> | void;
    onProgress?: (progress: BulkSaveProgress) => void;
  } = {}
): Promise<BulkSaveProgress> {
  const chunkSize = Math.min(100, Math.max(10, options.chunkSize ?? 50));
  const maxRetries = options.maxRetries ?? 2;
  const committedSet = new Set<string>(options.alreadyCommittedDocIds || []);

  const pendingItems = items.filter((item) => !committedSet.has(item.docId));
  const totalChunks = Math.ceil(pendingItems.length / chunkSize);

  const progress: BulkSaveProgress = {
    total: items.length,
    committedCount: committedSet.size,
    failedCount: 0,
    currentChunk: 0,
    totalChunks,
    committedDocIds: Array.from(committedSet),
    errors: [],
  };

  options.onProgress?.({ ...progress });

  const checkExisting = options.alwaysCheckExisting ?? true;

  for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
    if (options.shouldStop?.()) {
      break;
    }

    const start = chunkIdx * chunkSize;
    const rawSlice = pendingItems.slice(start, start + chunkSize);
    progress.currentChunk = chunkIdx + 1;

    // Crash-safe check: skip deterministic docIds that already exist in Firestore
    // to safely recover from a crash between batch.commit() and checkpoint persistence.
    const filterNonExistingSlice = (itemsToCheck: BulkSaveItem[]) =>
      skipExistingDocIds(itemsToCheck, async (docId) => {
        const snap = await getDoc(doc(db, QUESTION_PAPERS_COLLECTION, docId));
        return snap.exists();
      });

    let slice = rawSlice;
    if (checkExisting) {
      const { alreadyThere, missing } = await filterNonExistingSlice(rawSlice);
      if (alreadyThere.length > 0) {
        alreadyThere.forEach((id) => committedSet.add(id));
        progress.committedDocIds = Array.from(committedSet);
        progress.committedCount = committedSet.size;
        await options.onChunkCommitted?.(alreadyThere, { ...progress });
      }
      slice = missing;
    }

    if (slice.length === 0) {
      options.onProgress?.({ ...progress });
      continue;
    }

    let attempt = 0;
    let lastError: unknown = null;
    let succeeded = false;
    let tokenRefreshedOnPermDenied = false;

    while (attempt <= maxRetries && !succeeded) {
      try {
        const batch = writeBatch(db);
        for (const item of slice) {
          const ref = doc(db, QUESTION_PAPERS_COLLECTION, item.docId);
          batch.set(ref, {
            ownerId,
            ...sanitizePaperPayload(item.paper),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        succeeded = true;
      } catch (err) {
        lastError = err;
        attempt++;
        const isPermDenied = isPermissionDeniedError(err);
        if (isPermDenied && !tokenRefreshedOnPermDenied) {
          tokenRefreshedOnPermDenied = true;
          // Force ID token refresh once in case the Firestore SDK stream holds a stale auth claim
          try {
            await auth.currentUser?.getIdToken(true);
          } catch {
            // Ignore token refresh errors; subsequent diagnostics will surface auth state
          }
        }
        if (attempt <= maxRetries) {
          await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
        }
      }
    }

    if (succeeded) {
      const ids = slice.map((s) => s.docId);
      ids.forEach((id) => committedSet.add(id));
      progress.committedDocIds = Array.from(committedSet);
      progress.committedCount = committedSet.size;
      await options.onChunkCommitted?.(ids, { ...progress });
    } else {
      const errorCode = String((lastError as { code?: string })?.code || 'unknown');
      const rawMsg =
        lastError instanceof Error ? lastError.message : String(lastError || 'Unknown batch error');

      let emailVerifiedClaim: boolean | 'unknown' = 'unknown';
      let emailVerifiedClaimFresh: boolean | 'unknown' = 'unknown';
      let signInProvider = 'unknown';
      const currentUser = auth.currentUser;
      const authUidMatchesOwner = Boolean(currentUser && currentUser.uid === ownerId);
      if (currentUser) {
        try {
          const tokenRes = await currentUser.getIdTokenResult(false);
          emailVerifiedClaim = tokenRes?.claims?.email_verified === true;
          signInProvider = String(tokenRes?.signInProvider || 'unknown');
        } catch {
          emailVerifiedClaim = 'unknown';
        }
        try {
          const freshTokenRes = await currentUser.getIdTokenResult(true);
          emailVerifiedClaimFresh = freshTokenRes?.claims?.email_verified === true;
        } catch {
          emailVerifiedClaimFresh = 'unknown';
        }
      }

      let diagIdx = 0;
      let sampleSanitized = slice[0] ? sanitizePaperPayload(slice[0].paper) : null;
      let diag = slice[0] && sampleSanitized
        ? diagnosePaperRulePredicates(slice[0].docId, ownerId, sampleSanitized)
        : { isValidId: false, docIdLength: 0, failingPredicates: [] as string[] };
      if (diag.failingPredicates.length === 0) {
        for (let i = 1; i < slice.length; i++) {
          const candSanitized = sanitizePaperPayload(slice[i].paper);
          const candidate = diagnosePaperRulePredicates(
            slice[i].docId,
            ownerId,
            candSanitized
          );
          if (candidate.failingPredicates.length > 0) {
            diagIdx = i;
            diag = candidate;
            sampleSanitized = candSanitized;
            break;
          }
        }
      }

      const arrayLengths = sampleSanitized
        ? {
            quranQuestions: sampleSanitized.quranQuestions.length,
            tajweedQuestionIds: sampleSanitized.tajweedQuestionIds.length,
            duaMasalaQuestionIds: sampleSanitized.duaMasalaQuestionIds.length,
            tajweedSnapshot: sampleSanitized.tajweedSnapshot.length,
            duaMasalaSnapshot: sampleSanitized.duaMasalaSnapshot.length,
          }
        : null;

      const allQuranKeys = sampleSanitized
        ? sampleSanitized.quranQuestions.slice(0, 3).map((q) => Object.keys(q).sort())
        : [];
      const numericChecks = sampleSanitized
        ? sampleSanitized.quranQuestions.slice(0, 3).map((q) => ({
            id: `${typeof q.id}:${Number.isInteger(q.id)}:${q.id}`,
            onlinePage: 'onlinePage' in q ? `${typeof q.onlinePage}:${Number.isInteger(q.onlinePage)}:${q.onlinePage}` : 'absent',
            startLine: 'startLine' in q ? `${typeof q.startLine}:${Number.isInteger(q.startLine)}:${q.startLine}` : 'absent',
          }))
        : [];
      const strLengths = sampleSanitized
        ? {
            marhala: codePointLen(sampleSanitized.marhala),
            paraGroup: codePointLen(sampleSanitized.paraGroup),
            markaz: codePointLen(sampleSanitized.markaz),
            madrasa: codePointLen(sampleSanitized.madrasa),
            madrasaName: codePointLen(sampleSanitized.madrasaName),
            examTitle: codePointLen(sampleSanitized.examTitle),
            maxQuranText: Math.max(0, ...sampleSanitized.quranQuestions.map((q) => codePointLen(q.text))),
            maxSnapText: Math.max(
              0,
              ...sampleSanitized.tajweedSnapshot.map((s) => codePointLen(s.text)),
              ...sampleSanitized.duaMasalaSnapshot.map((s) => codePointLen(s.text))
            ),
          }
        : null;
      const duaMasalaTypeHex = sampleSanitized
        ? sampleSanitized.duaMasalaSnapshot.slice(0, 2).map((s) =>
            [...String(s.type)].map((c) => c.codePointAt(0)?.toString(16)).join(',')
          )
        : [];
      let getDocProbe = 'not-run';
      if (slice[diagIdx]) {
        try {
          const probeSnap = await getDoc(doc(db, QUESTION_PAPERS_COLLECTION, slice[diagIdx].docId));
          getDocProbe = probeSnap.exists() ? 'exists-same-owner' : 'missing-ok';
        } catch (probeErr) {
          getDocProbe = `err:${String((probeErr as { code?: string })?.code || 'unknown')}`;
        }
      }

      const hasBulkExtraFields = sampleSanitized
        ? {
            onlinePage: sampleSanitized.quranQuestions.some((q) => 'onlinePage' in q),
            startLine: sampleSanitized.quranQuestions.some((q) => 'startLine' in q),
            batchId: sampleSanitized.quranQuestions.some((q) => 'batchId' in q),
            mutashabihatIds: sampleSanitized.quranQuestions.some((q) => 'mutashabihatIds' in q),
          }
        : null;

      console.error('Bulk Save Failed Diagnostic:', {
        projectId: firebaseConfig.projectId,
        databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
        chunkIndex: chunkIdx,
        docIndex: start + diagIdx,
        sliceLength: slice.length,
        isValidId: diag.isValidId,
        docIdLength: diag.docIdLength,
        authUidMatchesOwner,
        emailVerifiedClaim,
        emailVerifiedClaimFresh,
        signInProvider,
        getDocProbe,
        hasBulkExtraFields,
        allQuranKeys,
        numericChecks,
        strLengths,
        duaMasalaTypeHex,
        arrayLengths,
        failingPredicates: diag.failingPredicates,
        errorCode,
        errorMessage: rawMsg,
      });

      const baseMsg = errorCode !== 'unknown' && !rawMsg.includes(errorCode)
        ? `[${errorCode}] ${rawMsg}`
        : rawMsg;
      const msg =
        errorCode === 'permission-denied' &&
        diag.failingPredicates.length === 0 &&
        authUidMatchesOwner &&
        emailVerifiedClaim === true
          ? `${baseMsg} — সব লোকাল যাচাই পাস করেছে। Firebase Console (${firebaseConfig.projectId} → Firestore → Rules)-এ সর্বশেষ firestore.rules সঠিকভাবে Publish করা আছে কিনা নিশ্চিত করুন।`
          : baseMsg;

      progress.failedCount += slice.length;
      progress.errors.push({
        chunkIndex: chunkIdx,
        startIdx: start,
        endIdx: start + slice.length - 1,
        error: msg,
      });
    }

    options.onProgress?.({ ...progress });
  }

  return progress;
}

export { setDoc };

/**
 * Loads ALL active questionPapers for an owner via deterministic cursor pagination
 * (orderBy documentId + startAfter), eliminating the un-ordered limit(250) bottleneck.
 */
export async function fetchAllActiveQuestionPapers(
  ownerId: string,
  pageSize = 250,
  onProgress?: (loaded: number) => void
): Promise<SavedQuestionPaper[]> {
  const safeSize = Math.min(500, Math.max(50, Math.floor(pageSize)));
  const all: SavedQuestionPaper[] = [];
  let cursor: QueryDocumentSnapshot | null = null;

  try {
    while (true) {
      const qRef: Query<DocumentData> = cursor
        ? query(
            collection(db, QUESTION_PAPERS_COLLECTION),
            where('ownerId', '==', ownerId),
            orderBy(documentId()),
            startAfter(cursor),
            fbLimit(safeSize)
          )
        : query(
            collection(db, QUESTION_PAPERS_COLLECTION),
            where('ownerId', '==', ownerId),
            orderBy(documentId()),
            fbLimit(safeSize)
          );

      const snap: QuerySnapshot<DocumentData> = await getDocs(qRef);
      if (snap.empty) break;

      for (const d of snap.docs) {
        all.push(mapDocToPaper(d.id, d.data()));
      }
      onProgress?.(all.length);

      if (snap.docs.length < safeSize) break;
      cursor = snap.docs[snap.docs.length - 1];
    }
    return all;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, QUESTION_PAPERS_COLLECTION);
  }
}
