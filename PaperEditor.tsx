import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Save,
  Printer,
  Download,
  RefreshCw,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Edit3,
  Check,
  AlertTriangle,
  KeyRound,
  FileText,
  ChevronDown,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  fetchDocumentFullText,
  logUserActivity,
  updateSavedExamPaper,
} from '../lib/firestoreService';
import { exportPaperToDocx, exportPaperToPdf, ExportScope } from '../utils/exportPaper';
import { readApiJsonOrThrow } from '../utils/safeFetchJson';
import { CodeBlock, MathText } from './MathCodeRenderer';
import type { ExamPaper, ExamQuestion, ExamSection, StudyDocument } from '../types';

interface PaperEditorProps {
  initialPaper: ExamPaper;
  documents: StudyDocument[];
  onBack: () => void;
  onPaperSaved: (updated: ExamPaper) => void;
}

function renumberAndRecalc(sections: ExamSection[]): { sections: ExamSection[]; calculatedTotal: number } {
  let num = 1;
  let total = 0;
  const next = sections.map((sec) => {
    let secTotal = 0;
    const qs = sec.questions.map((q) => {
      const m = Number(q.marks) || 0;
      secTotal += m;
      return { ...q, number: num++, marks: m };
    });
    total += secTotal;
    return { ...sec, totalMarks: secTotal, questions: qs };
  });
  return { sections: next, calculatedTotal: total };
}

export function PaperEditor({ initialPaper, documents, onBack, onPaperSaved }: PaperEditorProps) {
  const { user, getIdToken } = useAuth();
  const [paper, setPaper] = useState<ExamPaper>(initialPaper);
  const [targetMarks, setTargetMarks] = useState<number>(initialPaper.totalMarks);
  const [viewMode, setViewMode] = useState<'paper' | 'answer_key'>('paper');
  const [editingMeta, setEditingMeta] = useState(false);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [regenLoadingId, setRegenLoadingId] = useState<string | null>(null);
  const [regenPromptMap, setRegenPromptMap] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  const calculatedTotal = useMemo(
    () =>
      paper.sections.reduce(
        (sum, s) => sum + s.questions.reduce((qs, q) => qs + (Number(q.marks) || 0), 0),
        0
      ),
    [paper.sections]
  );

  const hasMarksMismatch = Math.abs(calculatedTotal - targetMarks) > 0.001;

  const updateSections = (nextSections: ExamSection[]) => {
    const { sections, calculatedTotal: newTotal } = renumberAndRecalc(nextSections);
    setPaper((prev) => ({ ...prev, sections, totalMarks: newTotal }));
    setDirty(true);
  };

  const handleQuestionChange = (
    sectionIdx: number,
    qIdx: number,
    patch: Partial<ExamQuestion>
  ) => {
    const next = paper.sections.map((sec, sI) => {
      if (sI !== sectionIdx) return sec;
      return {
        ...sec,
        questions: sec.questions.map((q, qI) => (qI === qIdx ? { ...q, ...patch } : q)),
      };
    });
    updateSections(next);
  };

  const handleDeleteQuestion = (sectionIdx: number, qIdx: number) => {
    const sec = paper.sections[sectionIdx];
    if (sec.questions.length <= 1 && paper.sections.length <= 1) {
      setErrorMessage('An examination paper must contain at least one question.');
      return;
    }
    const next = paper.sections
      .map((s, sI) => {
        if (sI !== sectionIdx) return s;
        return { ...s, questions: s.questions.filter((_, idx) => idx !== qIdx) };
      })
      .filter((s) => s.questions.length > 0);
    updateSections(next);
  };

  const handleMoveQuestion = (sectionIdx: number, qIdx: number, dir: -1 | 1) => {
    const sec = paper.sections[sectionIdx];
    const targetIdx = qIdx + dir;
    if (targetIdx < 0 || targetIdx >= sec.questions.length) return;
    const nextQs = [...sec.questions];
    const [moved] = nextQs.splice(qIdx, 1);
    nextQs.splice(targetIdx, 0, moved);
    const next = paper.sections.map((s, sI) => (sI === sectionIdx ? { ...s, questions: nextQs } : s));
    updateSections(next);
  };

  const handleAddQuestion = (sectionIdx: number) => {
    const sec = paper.sections[sectionIdx];
    const defaultMarks = sec.questions[0]?.marks || 2;
    const newQ: ExamQuestion = {
      id: `q-custom-${Date.now().toString(36)}`,
      number: 1,
      type: sec.type,
      questionText: 'New custom examination question...',
      marks: defaultMarks,
      topic: paper.topics[0] || paper.subject,
      difficulty: 'Medium',
      options:
        sec.type === 'mcq'
          ? ['A) Option 1', 'B) Option 2', 'C) Option 3', 'D) Option 4']
          : sec.type === 'true_false'
            ? ['True', 'False']
            : undefined,
      correctAnswer: 'Model answer...',
    };
    const next = paper.sections.map((s, sI) =>
      sI === sectionIdx ? { ...s, questions: [...s.questions, newQ] } : s
    );
    updateSections(next);
    setEditingQuestionId(newQ.id);
  };

  const handleRegenerateQuestion = async (sectionIdx: number, qIdx: number) => {
    const sec = paper.sections[sectionIdx];
    const targetQ = sec.questions[qIdx];
    setRegenLoadingId(targetQ.id);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      const existingQuestionTexts = paper.sections.flatMap((s) =>
        s.questions.map((q) => q.questionText)
      );

      let sourceExcerpt = '';
      if (paper.generationMode === 'source' && paper.sourceDocumentIds.length > 0) {
        const docMatch = documents.find((d) => paper.sourceDocumentIds.includes(d.id));
        if (docMatch) {
          sourceExcerpt = await fetchDocumentFullText(docMatch);
        }
      }

      const res = await fetch('/api/ai/regenerate-question', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          subject: paper.subject,
          academicLevel: paper.academicLevel,
          difficulty: paper.difficulty,
          language: paper.language,
          questionType: targetQ.type,
          marks: targetQ.marks,
          currentQuestionText: targetQ.questionText,
          existingQuestionTexts,
          customInstruction: regenPromptMap[targetQ.id] || '',
          includeDetailedSolutions: paper.includeDetailedSolutions,
          sourceExcerpt,
        }),
      });

      const data = await readApiJsonOrThrow<{ question: Partial<ExamQuestion>; error?: string }>(
        res,
        'Failed to regenerate question.'
      );

      handleQuestionChange(sectionIdx, qIdx, {
        ...data.question,
        marks: targetQ.marks,
      });
      setStatusMessage(`Question ${targetQ.number} regenerated.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to regenerate question.');
    } finally {
      setRegenLoadingId(null);
    }
  };

  const handleSave = async () => {
    if (!user) return;
    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const toSave: ExamPaper = {
        ...paper,
        totalMarks: calculatedTotal,
      };
      await updateSavedExamPaper(paper.id, toSave, user.uid);
      setPaper(toSave);
      setTargetMarks(calculatedTotal);
      setDirty(false);
      setStatusMessage('Examination paper saved to your account.');
      onPaperSaved(toSave);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async (format: 'pdf' | 'docx', scope: ExportScope) => {
    setExportMenuOpen(false);
    const exportPaperObj = { ...paper, totalMarks: calculatedTotal };
    if (format === 'pdf') {
      exportPaperToPdf(exportPaperObj, scope);
    } else {
      await exportPaperToDocx(exportPaperObj, scope);
    }
    if (user) {
      await logUserActivity(user.uid, 'paper_exported', `${paper.title} (${format.toUpperCase()})`, paper.subject).catch(() => {});
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Action Toolbar (hidden when printing) */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>
          <div className="min-w-0">
            <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
              {paper.title}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {paper.subject} · <span className="tabular-nums">{calculatedTotal}</span> Marks ·{' '}
              <span className="tabular-nums">{paper.durationMinutes}</span> min
              {dirty ? ' · Unsaved edits' : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Student Paper vs Answer Key Toggle */}
          <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('paper')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'paper'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Exam Paper</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('answer_key')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'answer_key'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Answer Key</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setEditingMeta((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>{editingMeta ? 'Done Metadata' : 'Edit Header'}</span>
          </button>

          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg disabled:opacity-60 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save Changes'}</span>
          </button>

          {/* Print Button */}
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </button>

          {/* Export Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setExportMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 dark:hover:bg-slate-600 rounded-lg whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
            {exportMenuOpen && (
              <div className="absolute right-0 mt-2 w-60 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg py-1.5 z-30 text-xs">
                <p className="px-3 py-1 font-semibold text-slate-400 uppercase tracking-wider text-[10px]">
                  PDF Downloads
                </p>
                <button
                  type="button"
                  onClick={() => handleExport('pdf', 'paper')}
                  className="w-full text-left px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200"
                >
                  Download Exam Paper (.pdf)
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('pdf', 'answer_key')}
                  className="w-full text-left px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200"
                >
                  Download Answer Key (.pdf)
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('pdf', 'both')}
                  className="w-full text-left px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200"
                >
                  Download Paper + Answer Key (.pdf)
                </button>

                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                <p className="px-3 py-1 font-semibold text-slate-400 uppercase tracking-wider text-[10px]">
                  Word DOCX Downloads
                </p>
                <button
                  type="button"
                  onClick={() => handleExport('docx', 'paper')}
                  className="w-full text-left px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200"
                >
                  Download Exam Paper (.docx)
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('docx', 'answer_key')}
                  className="w-full text-left px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200"
                >
                  Download Answer Key (.docx)
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('docx', 'both')}
                  className="w-full text-left px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200"
                >
                  Download Paper + Answer Key (.docx)
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Validation / Status Banners */}
      {hasMarksMismatch && (
        <div className="no-print flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Marks validation notice: Section marks currently total <strong className="tabular-nums">{calculatedTotal}</strong>, while your initial target was <strong className="tabular-nums">{targetMarks}</strong>.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setTargetMarks(calculatedTotal)}
            className="font-semibold underline whitespace-nowrap"
          >
            Accept {calculatedTotal} as new Total Marks
          </button>
        </div>
      )}

      {statusMessage && (
        <div className="no-print p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
          <span>{statusMessage}</span>
          <button type="button" onClick={() => setStatusMessage(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="no-print p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between">
          <span>{errorMessage}</span>
          <button type="button" onClick={() => setErrorMessage(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Metadata Editor Drawer */}
      {editingMeta && (
        <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Edit Examination Header & Instructions
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Institution Name</label>
              <input
                type="text"
                value={paper.institutionName}
                onChange={(e) => {
                  setPaper((p) => ({ ...p, institutionName: e.target.value }));
                  setDirty(true);
                }}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Examination Title</label>
              <input
                type="text"
                value={paper.title}
                onChange={(e) => {
                  setPaper((p) => ({ ...p, title: e.target.value }));
                  setDirty(true);
                }}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Subject</label>
              <input
                type="text"
                value={paper.subject}
                onChange={(e) => {
                  setPaper((p) => ({ ...p, subject: e.target.value }));
                  setDirty(true);
                }}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Course Code</label>
              <input
                type="text"
                value={paper.courseCode}
                onChange={(e) => {
                  setPaper((p) => ({ ...p, courseCode: e.target.value }));
                  setDirty(true);
                }}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Class / Semester</label>
              <input
                type="text"
                value={paper.classOrSemester}
                onChange={(e) => {
                  setPaper((p) => ({ ...p, classOrSemester: e.target.value }));
                  setDirty(true);
                }}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Date</label>
                <input
                  type="text"
                  value={paper.examDate}
                  onChange={(e) => {
                    setPaper((p) => ({ ...p, examDate: e.target.value }));
                    setDirty(true);
                  }}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Time (Min)</label>
                <input
                  type="number"
                  min={5}
                  max={360}
                  value={paper.durationMinutes}
                  onChange={(e) => {
                    setPaper((p) => ({ ...p, durationMinutes: Math.max(5, Number(e.target.value) || 60) }));
                    setDirty(true);
                  }}
                  className="w-full px-3 py-2 tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>
          </div>

          <div className="text-xs">
            <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
              General Examination Instructions (one per line)
            </label>
            <textarea
              rows={3}
              value={paper.instructions.join('\n')}
              onChange={(e) => {
                const lines = e.target.value.split('\n').filter((l) => l.trim().length > 0);
                setPaper((p) => ({ ...p, instructions: lines }));
                setDirty(true);
              }}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>
        </div>
      )}

      {/* Print-Ready Examination Sheet */}
      <div className="print-only-sheet max-w-4xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-12 shadow-sm font-serif-exam text-slate-900 dark:text-slate-100">
        {/* Formal Header */}
        <div className="text-center border-b-2 border-slate-900 dark:border-slate-600 pb-5 mb-6">
          {paper.institutionName && (
            <p className="font-sans text-xs sm:text-sm font-bold uppercase tracking-widest text-slate-700 dark:text-slate-300 mb-1">
              {paper.institutionName}
            </p>
          )}
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight">
            {viewMode === 'answer_key' ? `${paper.title} — ANSWER KEY & SOLUTIONS` : paper.title}
          </h2>
          <div className="mt-3 flex flex-wrap justify-center gap-x-6 gap-y-1 font-sans text-xs text-slate-600 dark:text-slate-400">
            <span>
              <strong>Subject:</strong> {paper.subject}
            </span>
            {paper.courseCode && (
              <span>
                <strong>Course Code:</strong> {paper.courseCode}
              </span>
            )}
            {paper.classOrSemester && (
              <span>
                <strong>Class / Semester:</strong> {paper.classOrSemester}
              </span>
            )}
            {paper.examDate && (
              <span>
                <strong>Date:</strong> {paper.examDate}
              </span>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap justify-center gap-x-8 gap-y-1 font-sans text-xs text-slate-700 dark:text-slate-300">
            <span>
              <strong>Time Allowed:</strong> {paper.durationMinutes} Minutes
            </span>
            <span className="tabular-nums">
              <strong>Maximum Marks:</strong> {calculatedTotal}
            </span>
          </div>
        </div>

        {/* Student Fields & Instructions (Exam Paper View) */}
        {viewMode === 'paper' && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border border-slate-300 dark:border-slate-700 rounded-lg px-4 py-3 mb-6 font-sans text-xs">
              <div>
                <span className="font-semibold">Student Name:</span>{' '}
                <span className="inline-block border-b border-slate-400 w-44">&nbsp;</span>
              </div>
              <div>
                <span className="font-semibold">Roll Number:</span>{' '}
                <span className="inline-block border-b border-slate-400 w-36">&nbsp;</span>
              </div>
            </div>

            {paper.instructions.length > 0 && (
              <div className="mb-8 font-sans text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                <p className="font-bold uppercase tracking-wider text-xs text-slate-900 dark:text-white mb-2">
                  General Instructions
                </p>
                <ul className="list-disc pl-5 space-y-1">
                  {paper.instructions.map((instr, idx) => (
                    <li key={idx}>
                      <MathText text={instr} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        {/* Sections & Questions */}
        <div className="space-y-9">
          {paper.sections.map((section, sIdx) => (
            <div key={section.id} className="space-y-4">
              {/* Section Heading */}
              <div className="border-y border-slate-300 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/70 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 font-sans">
                {editingMeta ? (
                  <input
                    type="text"
                    value={section.title}
                    onChange={(e) => {
                      const next = paper.sections.map((s, idx) =>
                        idx === sIdx ? { ...s, title: e.target.value } : s
                      );
                      setPaper((p) => ({ ...p, sections: next }));
                      setDirty(true);
                    }}
                    className="font-bold text-xs sm:text-sm bg-white dark:bg-slate-900 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 flex-1"
                  />
                ) : (
                  <h3 className="text-xs sm:text-sm font-bold tracking-wide text-slate-900 dark:text-white">
                    {section.title}
                  </h3>
                )}
                <span className="text-xs font-bold tabular-nums text-slate-700 dark:text-slate-300">
                  [{section.totalMarks} Marks]
                </span>
              </div>

              {viewMode === 'paper' && section.instructions && (
                <p className="text-xs sm:text-sm italic text-slate-600 dark:text-slate-400">
                  <MathText text={section.instructions} />
                </p>
              )}

              <div className="space-y-6">
                {section.questions.map((q, qIdx) => {
                  const isEditingThis = editingQuestionId === q.id;
                  const isRegenerating = regenLoadingId === q.id;

                  return (
                    <div
                      key={q.id}
                      className="print-avoid-break group relative rounded-xl transition-colors"
                    >
                      {/* Inline Question Actions (no-print) */}
                      <div className="no-print flex flex-wrap items-center justify-between gap-2 mb-1.5 font-sans text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          {q.topic} · {q.difficulty}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleMoveQuestion(sIdx, qIdx, -1)}
                            disabled={qIdx === 0}
                            title="Move Up"
                            className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded disabled:opacity-30"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveQuestion(sIdx, qIdx, 1)}
                            disabled={qIdx === section.questions.length - 1}
                            title="Move Down"
                            className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded disabled:opacity-30"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRegenerateQuestion(sIdx, qIdx)}
                            disabled={isRegenerating}
                            className="inline-flex items-center gap-1 px-2 py-1 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 text-indigo-700 dark:text-indigo-400 rounded font-medium"
                          >
                            <RefreshCw className={`w-3 h-3 ${isRegenerating ? 'animate-spin' : ''}`} />
                            <span>{isRegenerating ? 'Regenerating...' : 'Regenerate'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingQuestionId(isEditingThis ? null : q.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 rounded font-medium"
                          >
                            {isEditingThis ? <Check className="w-3 h-3" /> : <Edit3 className="w-3 h-3" />}
                            <span>{isEditingThis ? 'Done' : 'Edit'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteQuestion(sIdx, qIdx)}
                            title="Delete Question"
                            className="p-1 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-rose-600 dark:text-rose-400 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {isEditingThis ? (
                        <div className="no-print p-4 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-3 font-sans text-xs">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="sm:col-span-2">
                              <label className="block font-semibold mb-1">Question Text (Supports LaTeX $...$)</label>
                              <textarea
                                rows={3}
                                value={q.questionText}
                                onChange={(e) =>
                                  handleQuestionChange(sIdx, qIdx, { questionText: e.target.value })
                                }
                                className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                              />
                            </div>
                            <div className="space-y-2">
                              <div>
                                <label className="block font-semibold mb-1">Marks</label>
                                <input
                                  type="number"
                                  min={1}
                                  max={100}
                                  value={q.marks}
                                  onChange={(e) =>
                                    handleQuestionChange(sIdx, qIdx, {
                                      marks: Math.max(1, Number(e.target.value) || 1),
                                    })
                                  }
                                  className="w-full px-3 py-2 tabular-nums bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                                />
                              </div>
                              <div>
                                <label className="block font-semibold mb-1">Regenerate Guidance (Optional)</label>
                                <input
                                  type="text"
                                  value={regenPromptMap[q.id] || ''}
                                  onChange={(e) =>
                                    setRegenPromptMap((m) => ({ ...m, [q.id]: e.target.value }))
                                  }
                                  placeholder="e.g., Make harder / focus on graphs"
                                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                                />
                              </div>
                            </div>
                          </div>

                          {q.options && (
                            <div>
                              <label className="block font-semibold mb-1">Options (one per line)</label>
                              <textarea
                                rows={4}
                                value={q.options.join('\n')}
                                onChange={(e) =>
                                  handleQuestionChange(sIdx, qIdx, {
                                    options: e.target.value.split('\n').filter(Boolean),
                                  })
                                }
                                className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                              />
                            </div>
                          )}

                          {(q.codeSnippet !== undefined || q.type === 'programming') && (
                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                              <div>
                                <label className="block font-semibold mb-1">Code Language</label>
                                <input
                                  type="text"
                                  value={q.codeLanguage || ''}
                                  onChange={(e) =>
                                    handleQuestionChange(sIdx, qIdx, { codeLanguage: e.target.value })
                                  }
                                  placeholder="python / cpp / java"
                                  className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                                />
                              </div>
                              <div className="sm:col-span-3">
                                <label className="block font-semibold mb-1">Code Snippet</label>
                                <textarea
                                  rows={4}
                                  value={q.codeSnippet || ''}
                                  onChange={(e) =>
                                    handleQuestionChange(sIdx, qIdx, { codeSnippet: e.target.value })
                                  }
                                  className="w-full px-3 py-2 font-mono-code bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                                />
                              </div>
                            </div>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block font-semibold mb-1">Answer Key</label>
                              <textarea
                                rows={2}
                                value={q.correctAnswer}
                                onChange={(e) =>
                                  handleQuestionChange(sIdx, qIdx, { correctAnswer: e.target.value })
                                }
                                className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                              />
                            </div>
                            <div>
                              <label className="block font-semibold mb-1">Detailed Solution Steps</label>
                              <textarea
                                rows={2}
                                value={q.solutionSteps || ''}
                                onChange={(e) =>
                                  handleQuestionChange(sIdx, qIdx, { solutionSteps: e.target.value })
                                }
                                className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                              />
                            </div>
                          </div>
                        </div>
                      ) : viewMode === 'paper' ? (
                        /* Student Paper Question Render */
                        <div>
                          <div className="flex items-start justify-between gap-4 text-sm sm:text-base leading-relaxed">
                            <div className="flex-1">
                              <span className="font-bold mr-1.5">Q{q.number}.</span>
                              <MathText text={q.questionText} />
                            </div>
                            <span className="font-sans text-xs font-semibold text-slate-600 dark:text-slate-400 whitespace-nowrap shrink-0 tabular-nums mt-1">
                              ({q.marks} {q.marks === 1 ? 'Mark' : 'Marks'})
                            </span>
                          </div>

                          {q.codeSnippet && (
                            <CodeBlock code={q.codeSnippet} language={q.codeLanguage} />
                          )}

                          {q.options && q.options.length > 0 && (
                            <div className="mt-2.5 pl-6 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
                              {q.options.map((opt, oIdx) => (
                                <div key={oIdx}>
                                  <MathText text={opt} />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        /* Answer Key & Solutions Render */
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-4 text-sm font-semibold">
                            <div>
                              <span className="font-bold mr-1.5">Q{q.number}.</span>
                              <MathText text={q.questionText} />
                            </div>
                            <span className="font-sans text-xs font-semibold text-slate-500 whitespace-nowrap shrink-0 tabular-nums">
                              ({q.marks} Marks)
                            </span>
                          </div>
                          <div className="pl-5 p-3.5 rounded-lg bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-900/50 text-sm space-y-2">
                            <div>
                              <span className="font-sans text-xs font-bold uppercase tracking-wider text-indigo-800 dark:text-indigo-300 mr-2">
                                Answer:
                              </span>
                              <MathText text={q.correctAnswer} />
                            </div>
                            {q.solutionSteps && (
                              <div className="text-slate-700 dark:text-slate-300 text-xs sm:text-sm leading-relaxed">
                                <span className="font-sans text-xs font-bold text-slate-700 dark:text-slate-300 mr-1.5">
                                  Solution Steps:
                                </span>
                                <MathText text={q.solutionSteps} />
                              </div>
                            )}
                            {q.solutionCode && (
                              <CodeBlock code={q.solutionCode} language={q.codeLanguage || 'solution'} />
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="no-print pt-1">
                <button
                  type="button"
                  onClick={() => handleAddQuestion(sIdx)}
                  className="inline-flex items-center gap-1.5 text-xs font-sans font-semibold text-indigo-700 dark:text-indigo-400 hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add question to {section.title}</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
