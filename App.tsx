import React, { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { AuthModal } from './components/AuthModal';
import { AppShell, WorkspaceTab } from './components/AppShell';

function PaperPilotRoot() {
  const { user, authReady } = useAuth();
  const [inWorkspace, setInWorkspace] = useState(false);
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('dashboard');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'signup'>('login');

  useEffect(() => {
    // Automatically prompt verification modal if signed in with unverified email
    if (authReady && user && !user.emailVerified) {
      setAuthModalOpen(true);
    }
  }, [authReady, user]);

  const handleOpenAuth = (mode: 'login' | 'signup') => {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  };

  const handleEnterWorkspace = (tab: WorkspaceTab = 'dashboard') => {
    if (!user || !user.emailVerified) {
      handleOpenAuth('login');
      return;
    }
    setWorkspaceTab(tab);
    setInWorkspace(true);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 text-sm">
        Loading PaperPilot AI...
      </div>
    );
  }

  return (
    <>
      {inWorkspace && user && user.emailVerified ? (
        <AppShell
          initialTab={workspaceTab}
          onExitToLanding={() => setInWorkspace(false)}
        />
      ) : (
        <LandingPage
          onOpenAuth={handleOpenAuth}
          onEnterWorkspace={(tab) => handleEnterWorkspace(tab || 'dashboard')}
        />
      )}

      <AuthModal
        isOpen={authModalOpen}
        initialMode={authModalMode}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={() => {
          setWorkspaceTab('dashboard');
          setInWorkspace(true);
        }}
      />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <PaperPilotRoot />
      </AuthProvider>
    </ErrorBoundary>
  );
}
