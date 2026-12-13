import React, { useMemo, useState } from 'react';
import {
  Search,
  Copy,
  Trash2,
  FileDown,
  FileText,
  ExternalLink,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { deleteExamPaper, duplicateExamPaper } from '../lib/firestoreService';
import { exportPaperToDocx, exportPaperToPdf } from '../utils/exportPaper';
import type { ExamPaper } from '../types';

interface PaperHistoryProps {
  papers: ExamPaper[];
  loading: boolean;
  onOpenPaper: (paper: ExamPaper) => void;
  onPapersChanged: () => Promise<void>;
}

function formatDate(ts: unknown): string {
  if (!ts) return 'Recent';
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts) {
    const d = new Date(Number((ts as { seconds: number }).seconds) * 1000);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  return 'Recent';
}

export function PaperHistory({
  papers,
  loading,
  onOpenPaper,
  onPapersChanged,
}: PaperHistoryProps) {
  const { user } = useAuth();
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [confirmDelete, setConfirmDelete] = useState<ExamPaper | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const subjects = useMemo(
    () => Array.from(new Set(papers.map((p) => p.subject))).sort(),
    [papers]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return papers.filter((p) => {
      const matchSubj = subjectFilter === 'all' || p.subject === subjectFilter;
      const matchText =
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.subject.toLowerCase().includes(q) ||
        p.courseCode.toLowerCase().includes(q);
      return matchSubj && matchText;
    });
  }, [papers, search, subjectFilter]);

  const handleDuplicate = async (paper: ExamPaper) => {
    if (!user) return;
    setBusyId(paper.id);
    try {
      await duplicateExamPaper(paper, user.uid);
      await onPapersChanged();
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete || !user) return;
    setBusyId(confirmDelete.id);
    try {
      await deleteExamPaper(confirmDelete.id, confirmDelete.title, confirmDelete.subject, user.uid);
      await onPapersChanged();
      setConfirmDelete(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Paper History & Saved Exams
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Open, edit, duplicate, or export any of your previously generated examination papers.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by exam title, subject, or course code..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
          />
        </div>
        <select
          value={subjectFilter}
          onChange={(e) => setSubjectFilter(e.target.value)}
          className="px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
        >
          <option value="all">All Subjects ({papers.length})</option>
          {subjects.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-20 rounded-xl bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
          <FileText className="w-9 h-9 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-900 dark:text-white">
            {papers.length === 0 ? 'No saved papers yet' : 'No matching examination papers'}
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden divide-y divide-slate-200 dark:divide-slate-800">
          {filtered.map((paper) => (
            <div
              key={paper.id}
              className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
            >
              <div className="min-w-0 space-y-1">
                <button
                  type="button"
                  onClick={() => onOpenPaper(paper)}
                  className="text-sm font-bold text-slate-900 dark:text-white hover:text-indigo-700 dark:hover:text-indigo-400 text-left truncate block max-w-full"
                >
                  {paper.title}
                </button>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>{paper.subject}</span>
                  <span aria-hidden="true">·</span>
                  <span>{paper.academicLevel}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{paper.totalMarks} Marks</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{paper.durationMinutes} min</span>
                  <span aria-hidden="true">·</span>
                  <span>{paper.generationMode === 'source' ? 'Source-Based' : 'AI Knowledge'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatDate(paper.createdAt)}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenPaper(paper)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open & Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportPaperToPdf(paper, 'paper')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportPaperToDocx(paper, 'paper')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>DOCX</span>
                </button>
                <button
                  type="button"
                  disabled={busyId === paper.id}
                  onClick={() => handleDuplicate(paper)}
                  title="Duplicate Paper"
                  className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  <Copy className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={busyId === paper.id}
                  onClick={() => setConfirmDelete(paper)}
                  title="Delete Paper"
                  className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Delete Examination Paper?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Permanently delete <span className="font-semibold">{confirmDelete.title}</span>? This cannot be undone.
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === confirmDelete.id}
                onClick={handleDelete}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
              >
                {busyId === confirmDelete.id ? 'Deleting...' : 'Delete Paper'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
