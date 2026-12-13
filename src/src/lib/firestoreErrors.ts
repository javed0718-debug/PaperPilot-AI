import { FirebaseError } from 'firebase/app';

export enum OperationType {
  CREATE = 'create',
  READ = 'read',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
}

export function handleFirestoreError(
  error: unknown,
  operation: OperationType,
  path: string
): never {
  console.error('Firestore Error:', {
    operation,
    path,
    error,
  });

  if (error instanceof FirebaseError) {
    throw new Error(`Database ${operation} failed: ${error.message}`);
  }

  if (error instanceof Error) {
    throw error;
  }

  throw new Error(`Database ${operation} failed.`);
}
