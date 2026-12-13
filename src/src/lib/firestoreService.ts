
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';

import { db } from '../firebase';
import type { StudyDocument } from '../types';

type ExtractedDocumentPayload = Omit<
  StudyDocument,
  'id' | 'ownerId' | 'createdAt' | 'updatedAt'
>;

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

