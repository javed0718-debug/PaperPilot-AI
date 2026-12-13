import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Sparkles,
  FolderOpen,
  History,
  Settings,
  ShieldCheck,
  LogOut,
  Sun,
  Moon,
  Menu,
  X,
  ArrowLeft,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  fetchUserActivityLogs,
  fetchUserDocuments,
  fetchUserPapers,
} from '../lib/firestoreService';
import type { ActivityLog, ExamPaper, StudyDocument } from '../types';
import { DashboardView } from './DashboardView';
import { DocumentLibrary } from './DocumentLibrary';
import { PaperGenerator } from './PaperGenerator';
import { PaperEditor } from './PaperEditor';
import { PaperHistory } from './PaperHistory';
import { SettingsView } from './SettingsView';
import { AdminPanel } from './AdminPanel';

export type WorkspaceTab =
  | 'dashboard'
  | 'generator'
  | 'documents'
  | 'history'
  | 'settings'
  | 'admin';

interface AppShellProps {
  initialTab?: WorkspaceTab;
  onExitToLanding: () => void;
}

export function AppShell({ initialTab = 'dashboard', onExitToLanding }: AppShellProps) {
  const { user, authReady, profile, isAdmin, theme, toggleTheme, logout } = useAuth();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>(initialTab);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [documents, setDocuments] = useState<StudyDocument[]>([]);
  const [papers, setPapers] = useState<ExamPaper[]>([]);
  const [activities, setActivities] = useState<ActivityLog[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  const [activePaper, setActivePaper] = useState<ExamPaper | null>(null);
  const [preselectedDoc, setPreselectedDoc] = useState<StudyDocument | null>(null);

  const refreshWorkspaceData = useCallback(async () => {
    if (!authReady || !user || !user.emailVerified) return;
    setLoadingData(true);
    try {
      const [docs, paperList, logs] = await Promise.all([
        fetchUserDocuments(user.uid),
        fetchUserPapers(user.uid),
        fetchUserActivityLogs(user.uid),
      ]);
      setDocuments(docs);
      setPapers(paperList);
      setActivities(logs);
    } finally {
      setLoadingData(false);
    }
  }, [authReady, user]);

  const refreshDocumentsAndActivity = useCallback(async () => {
    if (!authReady || !user || !user.emailVerified) return;
    const [docs, logs] = await Promise.all([
      fetchUserDocuments(user.uid),
      fetchUserActivityLogs(user.uid),
    ]);
    setDocuments(docs);
    setActivities(logs);
  }, [authReady, user]);

  const refreshPapersAndActivity = useCallback(async () => {
    if (!authReady || !user || !user.emailVerified) return;
    const [paperList, logs] = await Promise.all([
      fetchUserPapers(user.uid),
      fetchUserActivityLogs(user.uid),
    ]);
    setPapers(paperList);
    setActivities(logs);
  }, [authReady, user]);

  const refreshActivitiesOnly = useCallback(async () => {
    if (!authReady || !user || !user.emailVerified) return;
    const logs = await fetchUserActivityLogs(user.uid);
    setActivities(logs);
  }, [authReady, user]);

  useEffect(() => {
    refreshWorkspaceData();
  }, [refreshWorkspaceData]);

  const handleOpenPaper = (paper: ExamPaper) => {
    setActivePaper(paper);
  };

  const handleNavigate = (tab: WorkspaceTab) => {
    setActivePaper(null);
    if (tab !== 'generator') {
      setPreselectedDoc(null);
    }
    setActiveTab(tab);
    setMobileNavOpen(false);
  };

  const navItems: Array<{ id: WorkspaceTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'generator', label: 'Paper Generator', icon: Sparkles },
    { id: 'documents', label: 'Document Library', icon: FolderOpen },
    { id: 'history', label: 'Paper History', icon: History },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  if (isAdmin) {
    navItems.push({ id: 'admin', label: 'Admin Console', icon: ShieldCheck });
  }

  const currentBreadcrumb = activePaper
    ? `Paper Editor / ${activePaper.subject}`
    : navItems.find((n) => n.id === activeTab)?.label || 'Workspace';

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
      <div className="h-16 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <button
          type="button"
          onClick={onExitToLanding}
          className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap"
        >
          PaperPilot AI
        </button>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-lg"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isCurrent = !activePaper && activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavigate(item.id)}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                isCurrent
                  ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-semibold'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
            {profile?.displayName || user?.displayName || 'Educator'}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {profile?.email || user?.email}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onExitToLanding}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Home</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              await logout();
              onExitToLanding();
            }}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 rounded-lg"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">{sidebarContent}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="no-print h-16 px-4 sm:px-8 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 truncate">
              Workspace / {currentBreadcrumb}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle light or dark theme"
              className="p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            {!activePaper && activeTab !== 'generator' && (
              <button
                type="button"
                onClick={() => handleNavigate('generator')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">New Exam Paper</span>
                <span className="sm:hidden">New</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto">
          {activePaper ? (
            <PaperEditor
              initialPaper={activePaper}
              documents={documents}
              onBack={() => {
                setActivePaper(null);
              }}
              onPaperSaved={(updated) => {
                setActivePaper(updated);
                setPapers((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
                void refreshActivitiesOnly();
              }}
            />
          ) : activeTab === 'dashboard' ? (
            <DashboardView
              profile={profile}
              papers={papers}
              documents={documents}
              activities={activities}
              loadingData={loadingData}
              onNavigate={(tab) => handleNavigate(tab)}
              onOpenPaper={handleOpenPaper}
            />
          ) : activeTab === 'documents' ? (
            <DocumentLibrary
              documents={documents}
              loading={loadingData}
              onDocumentsChanged={refreshDocumentsAndActivity}
              onGenerateFromDocument={(docItem) => {
                setPreselectedDoc(docItem);
                setActiveTab('generator');
              }}
            />
          ) : activeTab === 'generator' ? (
            <PaperGenerator
              profile={profile}
              documents={documents}
              preselectedDoc={preselectedDoc}
              onPaperGenerated={(paper) => {
                setPapers((prev) => [paper, ...prev.filter((p) => p.id !== paper.id)]);
                setActivePaper(paper);
                void refreshActivitiesOnly();
              }}
              onGoToDocuments={() => handleNavigate('documents')}
            />
          ) : activeTab === 'history' ? (
            <PaperHistory
              papers={papers}
              loading={loadingData}
              onOpenPaper={handleOpenPaper}
              onPapersChanged={refreshPapersAndActivity}
            />
          ) : activeTab === 'settings' ? (
            <SettingsView />
          ) : activeTab === 'admin' && isAdmin ? (
            <AdminPanel />
          ) : (
            <DashboardView
              profile={profile}
              papers={papers}
              documents={documents}
              activities={activities}
              loadingData={loadingData}
              onNavigate={(tab) => handleNavigate(tab)}
              onOpenPaper={handleOpenPaper}
            />
          )}
        </main>
      </div>
    </div>
  );
}
