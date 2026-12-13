import React, { useMemo } from 'react';
import {
  Plus,
  Upload,
  FileText,
  BookOpen,
  ArrowRight,
  Clock,
  FileDown,
} from 'lucide-react';
import type { ActivityLog, ExamPaper, StudyDocument, UserProfile } from '../types';
import { exportPaperToPdf } from '../utils/exportPaper';

interface DashboardViewProps {
  profile: UserProfile | null;
  papers: ExamPaper[];
  documents: StudyDocument[];
  activities: ActivityLog[];
  loadingData: boolean;
  onNavigate: (tab: 'generator' | 'documents' | 'history' | 'settings') => void;
  onOpenPaper: (paper: ExamPaper) => void;
}

function formatDate(ts: unknown): string {
  if (!ts) return 'Just now';
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts) {
    const d = new Date(Number((ts as { seconds: number }).seconds) * 1000);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  return 'Recent';
}

function formatActionLabel(action: ActivityLog['action']): string {
  switch (action) {
    case 'document_uploaded':
      return 'Uploaded study document';
    case 'paper_generated':
      return 'Generated exam paper';
    case 'paper_edited':
      return 'Updated exam paper';
    case 'paper_duplicated':
      return 'Duplicated exam paper';
    case 'paper_exported':
      return 'Exported exam booklet';
    case 'document_deleted':
      return 'Removed document';
    case 'paper_deleted':
      return 'Deleted exam paper';
    default:
      return 'Activity';
  }
}

export function DashboardView({
  profile,
  papers,
  documents,
  activities,
  loadingData,
  onNavigate,
  onOpenPaper,
}: DashboardViewProps) {
  const uniqueSubjects = useMemo(
    () =>
      new Set([
        ...papers.map((p) => p.subject),
        ...documents.map((d) => d.subject),
      ]).size,
    [papers, documents]
  );

  const totalMarksAuthored = useMemo(
    () => papers.reduce((sum, p) => sum + (Number(p.totalMarks) || 0), 0),
    [papers]
  );

  const totalPagesIndexed = useMemo(
    () => documents.reduce((sum, d) => sum + (d.pageCount || 0), 0),
    [documents]
  );

  // Subject breakdown
  const subjectBreakdown = useMemo(
    () =>
      Object.entries(
        papers.reduce<Record<string, { count: number; totalMarks: number }>>((acc, p) => {
          const key = p.subject || 'General';
          if (!acc[key]) acc[key] = { count: 0, totalMarks: 0 };
          acc[key].count += 1;
          acc[key].totalMarks += Number(p.totalMarks) || 0;
          return acc;
        }, {})
      )
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 6),
    [papers]
  );

  return (
    <div className="space-y-8">
      {/* Welcome Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Welcome back, {profile?.displayName || 'Educator'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            {profile?.institutionName
              ? `${profile.institutionName} · Examination Workspace`
              : 'Manage your study materials, generate structured exam papers, and export booklets.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('documents')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            <span>Upload Document</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('generator')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Quick Generate Paper</span>
          </button>
        </div>
      </div>

      {/* Real KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Saved Papers
          </p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1.5 tabular-nums">
            {loadingData ? '—' : papers.length}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {profile?.papersGeneratedCount ?? papers.length} total generated
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Uploaded Documents
          </p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1.5 tabular-nums">
            {loadingData ? '—' : documents.length}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {totalPagesIndexed} pages indexed
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Subjects Covered
          </p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1.5 tabular-nums">
            {loadingData ? '—' : uniqueSubjects}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Across library & exams
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Marks Authored
          </p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1.5 tabular-nums">
            {loadingData ? '—' : totalMarksAuthored}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Validated examination marks
          </p>
        </div>
      </div>

      {/* Main Content Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Recent Generated Papers */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Recent Examination Papers
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 dark:text-indigo-400 hover:underline"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {loadingData ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
              ))}
            </div>
          ) : papers.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <FileText className="w-9 h-9 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                No examination papers generated yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                Create your first exam paper from an uploaded PDF/DOCX/PPTX document or generate one directly from AI subject knowledge.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('generator')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create First Paper</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {papers.slice(0, 6).map((paper) => (
                <div
                  key={paper.id}
                  className="px-6 py-4 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onOpenPaper(paper)}
                    className="text-left min-w-0 flex-1"
                  >
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {paper.title}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span>{paper.subject}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{paper.totalMarks} Marks</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{paper.durationMinutes} min</span>
                      <span aria-hidden="true">·</span>
                      <span>{paper.generationMode === 'source' ? 'Source-Based' : 'AI Knowledge'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDate(paper.updatedAt)}</span>
                    </div>
                  </button>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => exportPaperToPdf(paper, 'paper')}
                      title="Quick Export PDF"
                      className="p-2 text-slate-500 hover:text-indigo-700 dark:hover:text-indigo-400 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <FileDown className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenPaper(paper)}
                      className="px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 rounded-lg"
                    >
                      Open
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right Column: Subject History & Recent Activity */}
        <div className="lg:col-span-4 space-y-6">
          {/* Subject-wise History */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Subject-wise Paper History
              </h2>
              <BookOpen className="w-4 h-4 text-slate-400" />
            </div>

            {subjectBreakdown.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your subject breakdown will appear once you generate your first paper.
              </p>
            ) : (
              <div className="space-y-3">
                {subjectBreakdown.map(([subject, stats]) => (
                  <div key={subject} className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate pr-3">
                      {subject}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      {stats.count} {stats.count === 1 ? 'paper' : 'papers'} · {stats.totalMarks} marks
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recent Activity */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Recent Activity
              </h2>
              <Clock className="w-4 h-4 text-slate-400" />
            </div>

            {activities.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No recorded activity yet.
              </p>
            ) : (
              <div className="space-y-3">
                {activities.slice(0, 6).map((act) => (
                  <div key={act.id} className="text-xs space-y-0.5">
                    <p className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {formatActionLabel(act.action)}: {act.targetTitle}
                    </p>
                    <p className="text-slate-500 dark:text-slate-400">
                      {act.subject} · {formatDate(act.createdAt)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
