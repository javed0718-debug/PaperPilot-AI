
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';

import { db } from '../firebase';
import type {
  ActivityLog,
  ExamPaper,
  StudyDocument,
} from '../types';

type ExtractedDocumentPayload = Omit<
  StudyDocument,
  'id' | 'ownerId' | 'createdAt' | 'updatedAt'
>;

type NewExamPaperPayload = Omit<
  ExamPaper,
  'id' | 'ownerId' | 'createdAt' | 'updatedAt'
>;

function getTimestamp(value: unknown): number {
  if (value instanceof Date) return value.getTime();

  if (
    value &&
    typeof value === 'object' &&
    'toMillis' in value &&
    typeof value.toMillis === 'function'
  ) {
    return value.toMillis();
  }

  return 0;
}

export async function saveExtractedDocument(
  userId: string,
  documentData: ExtractedDocumentPayload
): Promise<string> {
  const documentRef = doc(collection(db, 'documents'));

  await setDoc(documentRef, {
    ...documentData,
    ownerId: userId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return documentRef.id;
}

export async function fetchDocumentFullText(
  document: StudyDocument
): Promise<string> {
  if (typeof document.extractedText !== 'string') {
    throw new Error(`Extracted text is unavailable for ${document.title}.`);
  }

  if (!document.extractedText.trim()) {
    throw new Error(`${document.title} contains no extracted text.`);
  }

  return document.extractedText;
}

export async function saveNewExamPaper(
  userId: string,
  paperData: NewExamPaperPayload
): Promise<ExamPaper> {
  const paperRef = doc(collection(db, 'papers'));

  const paperToSave = {
    ...paperData,
    ownerId: userId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(paperRef, paperToSave);

  await addDoc(collection(db, 'activityLogs'), {
    ownerId: userId,
    action: 'paper_generated',
    targetTitle: paperData.title,
    subject: paperData.subject,
    createdAt: serverTimestamp(),
  });

  return {
    ...paperData,
    id: paperRef.id,
    ownerId: userId,
  };
}

export async function deleteStudyDocument(
  documentId: string,
  title: string,
  subject: string,
  userId: string
): Promise<void> {
  await deleteDoc(doc(db, 'documents', documentId));

  await addDoc(collection(db, 'activityLogs'), {
    ownerId: userId,
    action: 'document_deleted',
    targetTitle: title,
    subject,
    createdAt: serverTimestamp(),
  });
}

export async function fetchUserDocuments(
  userId: string
): Promise<StudyDocument[]> {
  const documentsQuery = query(
    collection(db, 'documents'),
    where('ownerId', '==', userId)
  );

  const snapshot = await getDocs(documentsQuery);

  return snapshot.docs
    .map((item) => ({
      ...item.data(),
      id: item.id,
    } as StudyDocument))
    .sort(
      (a, b) =>
        getTimestamp(b.createdAt) - getTimestamp(a.createdAt)
    );
}

export async function fetchUserPapers(
  userId: string
): Promise<ExamPaper[]> {
  const papersQuery = query(
    collection(db, 'papers'),
    where('ownerId', '==', userId)
  );

  const snapshot = await getDocs(papersQuery);

  return snapshot.docs
    .map((item) => ({
      ...item.data(),
      id: item.id,
    } as ExamPaper))
    .sort(
      (a, b) =>
        getTimestamp(b.createdAt) - getTimestamp(a.createdAt)
    );
}

export async function fetchUserActivityLogs(
  userId: string
): Promise<ActivityLog[]> {
  const logsQuery = query(
    collection(db, 'activityLogs'),
    where('ownerId', '==', userId)
  );

  const snapshot = await getDocs(logsQuery);

  return snapshot.docs
    .map((item) => ({
      ...item.data(),
      id: item.id,
    } as ActivityLog))
    .sort(
      (a, b) =>
        getTimestamp(b.createdAt) - getTimestamp(a.createdAt)
    );
}
