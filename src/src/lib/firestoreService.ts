
import {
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
import { useAuth } from '../context/AuthContext';
import type { StudyDocument } from '../types';

export async function saveExtractedDocument(
  documentData: Omit<StudyDocument, 'id'>
): Promise<string> {
  const documentRef = doc(collection(db, 'documents'));

  await setDoc(documentRef, {
    ...documentData,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return documentRef.id;
}

export async function deleteStudyDocument(documentId: string): Promise<void> {
  await deleteDoc(doc(db, 'documents', documentId));
}
