import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut,
  updateProfile,
  updatePassword,
} from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db, googleProvider } from '../firebase';
import { UserProfile } from '../types';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors';

const BOOTSTRAP_ADMIN_EMAIL = 'wardajaved0718@gmail.com';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  profile: UserProfile | null;
  loadingProfile: boolean;
  isAdmin: boolean;
  theme: 'light' | 'dark';
  setThemeMode: (mode: 'light' | 'dark' | 'system') => Promise<void>;
  toggleTheme: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  signupWithEmail: (params: {
    email: string;
    password: string;
    displayName: string;
    institutionName?: string;
    role: 'educator' | 'student';
  }) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshVerificationStatus: () => Promise<boolean>;
  updateUserProfile: (patch: Partial<UserProfile>) => Promise<void>;
  changeUserPassword: (newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  getIdToken: () => Promise<string>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function resolveEffectiveTheme(mode: 'light' | 'dark' | 'system'): 'light' | 'dark' {
  if (mode === 'system') {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }
  return mode;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('paperpilot_theme') as 'light' | 'dark' | 'system' | null;
      return resolveEffectiveTheme(saved || 'light');
    }
    return 'light';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const loadOrCreateProfile = useCallback(async (firebaseUser: User) => {
    if (!firebaseUser.emailVerified) {
      setProfile(null);
      setIsAdmin(false);
      return;
    }

    setLoadingProfile(true);
    const userPath = `users/${firebaseUser.uid}`;
    try {
      const userRef = doc(db, 'users', firebaseUser.uid);
      const snap = await getDoc(userRef);

      let adminFlag = firebaseUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
      if (!adminFlag) {
        try {
          const adminSnap = await getDoc(doc(db, 'admins', firebaseUser.uid));
          adminFlag = adminSnap.exists();
        } catch {
          adminFlag = false;
        }
      }
      setIsAdmin(adminFlag);

      if (snap.exists()) {
        const data = snap.data() as UserProfile;
        setProfile(data);
        if (data.role === 'admin') {
          setIsAdmin(true);
        }
        const resolved = resolveEffectiveTheme(data.theme || 'light');
        setTheme(resolved);
        localStorage.setItem('paperpilot_theme', data.theme || 'light');
      } else {
        const savedTheme = (localStorage.getItem('paperpilot_theme') as 'light' | 'dark' | 'system') || 'light';
        const pendingRole = localStorage.getItem('paperpilot_pending_role');
        const pendingInstitution = localStorage.getItem('paperpilot_pending_institution') || '';
        const role: 'educator' | 'student' = pendingRole === 'student' ? 'student' : 'educator';

        const newProfile: UserProfile = {
          uid: firebaseUser.uid,
          email: firebaseUser.email || '',
          displayName: (firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Educator').slice(0, 120),
          institutionName: pendingInstitution.slice(0, 160),
          role,
          theme: savedTheme,
          defaultLanguage: 'English',
          defaultDurationMinutes: 90,
          defaultDifficulty: 'Medium',
          defaultExportFormat: 'pdf',
          papersGeneratedCount: 0,
          documentsUploadedCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        await setDoc(userRef, newProfile);
        localStorage.removeItem('paperpilot_pending_role');
        localStorage.removeItem('paperpilot_pending_institution');
        setProfile(newProfile);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, userPath);
    } finally {
      setLoadingProfile(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        try {
          await loadOrCreateProfile(firebaseUser);
        } catch (err) {
          console.error('Failed loading profile:', err);
        }
      } else {
        setProfile(null);
        setIsAdmin(false);
      }
    });
    return unsubscribe;
  }, [loadOrCreateProfile]);

  const setThemeMode = useCallback(
    async (mode: 'light' | 'dark' | 'system') => {
      const resolved = resolveEffectiveTheme(mode);
      setTheme(resolved);
      localStorage.setItem('paperpilot_theme', mode);
      if (user && user.emailVerified && profile) {
        try {
          await updateDoc(doc(db, 'users', user.uid), {
            theme: mode,
            updatedAt: serverTimestamp(),
          });
          setProfile((prev) => (prev ? { ...prev, theme: mode } : prev));
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
        }
      }
    },
    [user, profile]
  );

  const toggleTheme = useCallback(async () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    await setThemeMode(next);
  }, [theme, setThemeMode]);

  const signInWithGoogle = useCallback(async () => {
    await signInWithPopup(auth, googleProvider);
  }, []);

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  }, []);

  const signupWithEmail = useCallback(
    async ({
      email,
      password,
      displayName,
      institutionName,
      role,
    }: {
      email: string;
      password: string;
      displayName: string;
      institutionName?: string;
      role: 'educator' | 'student';
    }) => {
      localStorage.setItem('paperpilot_pending_role', role);
      if (institutionName) {
        localStorage.setItem('paperpilot_pending_institution', institutionName);
      }
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 120) });
      await sendEmailVerification(cred.user);
    },
    []
  );

  const sendPasswordReset = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) throw new Error('No active session');
    await sendEmailVerification(auth.currentUser);
  }, []);

  const refreshVerificationStatus = useCallback(async () => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    const updatedUser = auth.currentUser;
    setUser(updatedUser);
    if (updatedUser.emailVerified) {
      await loadOrCreateProfile(updatedUser);
      return true;
    }
    return false;
  }, [loadOrCreateProfile]);

  const updateUserProfile = useCallback(
    async (patch: Partial<UserProfile>) => {
      if (!user) throw new Error('Must be signed in');
      const allowedPatch: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      const editableKeys: Array<keyof UserProfile> = [
        'displayName',
        'institutionName',
        'theme',
        'defaultLanguage',
        'defaultDurationMinutes',
        'defaultDifficulty',
        'defaultExportFormat',
      ];
      for (const k of editableKeys) {
        if (patch[k] !== undefined) {
          allowedPatch[k] = patch[k];
        }
      }

      if (typeof patch.displayName === 'string' && patch.displayName.trim()) {
        await updateProfile(user, { displayName: patch.displayName.trim().slice(0, 120) });
      }

      try {
        await updateDoc(doc(db, 'users', user.uid), allowedPatch);
        setProfile((prev) => (prev ? { ...prev, ...patch } : prev));
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      }
    },
    [user]
  );

  const changeUserPassword = useCallback(async (newPassword: string) => {
    if (!auth.currentUser) throw new Error('Must be signed in');
    await updatePassword(auth.currentUser, newPassword);
  }, []);

  const logout = useCallback(async () => {
    await signOut(auth);
    setProfile(null);
    setIsAdmin(false);
  }, []);

  const getIdToken = useCallback(async () => {
    if (!auth.currentUser) throw new Error('Authentication required.');
    return auth.currentUser.getIdToken();
  }, []);

  const contextValue = useMemo<AuthContextValue>(
    () => ({
      user,
      authReady,
      profile,
      loadingProfile,
      isAdmin,
      theme,
      setThemeMode,
      toggleTheme,
      signInWithGoogle,
      loginWithEmail,
      signupWithEmail,
      sendPasswordReset,
      resendVerificationEmail,
      refreshVerificationStatus,
      updateUserProfile,
      changeUserPassword,
      logout,
      getIdToken,
    }),
    [
      user,
      authReady,
      profile,
      loadingProfile,
      isAdmin,
      theme,
      setThemeMode,
      toggleTheme,
      signInWithGoogle,
      loginWithEmail,
      signupWithEmail,
      sendPasswordReset,
      resendVerificationEmail,
      refreshVerificationStatus,
      updateUserProfile,
      changeUserPassword,
      logout,
      getIdToken,
    ]
  );

  return <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
