import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  BrainCircuit,
  Sliders,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  ArrowRight,
  FileText,
} from 'lucide-react';
import {
  ALL_SUPPORTED_SUBJECTS,
  detectSubjectProfile,
  QUESTION_TYPE_META,
  SUBJECT_CATEGORIES,
} from '../data/subjects';
import { useAuth } from '../context/AuthContext';
import { fetchDocumentFullText, saveNewExamPaper } from '../lib/firestoreService';
import { readApiJsonOrThrow } from '../utils/safeFetchJson';
import type {
  AcademicLevel,
  DifficultyLevel,
  DistributionMode,
  DistributionSlot,
  ExamPaper,
  GenerationMode,
  QuestionType,
  StudyDocument,
  UserProfile,
} from '../types';

interface PaperGeneratorProps {
  profile: UserProfile | null;
  documents: StudyDocument[];
  preselectedDoc?: StudyDocument | null;
  onPaperGenerated: (paper: ExamPaper) => void;
  onGoToDocuments: () => void;
}

const QUESTION_TYPES_ORDER: QuestionType[] = [
  'mcq',
  'short',
  'long',
  'numerical',
  'programming',
  'practical',
  'true_false',
  'fill_blank',
  'case_based',
];

const ACADEMIC_LEVELS: AcademicLevel[] = [
  'Middle School',
  'High School',
  'Undergraduate',
  'Postgraduate',
  'Professional Certification',
];

const LANGUAGES = ['English', 'Urdu', 'Arabic', 'French', 'Spanish', 'German'];

export function PaperGenerator({
  profile,
  documents,
  preselectedDoc,
  onPaperGenerated,
  onGoToDocuments,
}: PaperGeneratorProps) {
  const { user, getIdToken } = useAuth();

  // Mode A vs Mode B
  const [generationMode, setGenerationMode] = useState<GenerationMode>(
    preselectedDoc ? 'source' : 'knowledge'
  );
  const [distributionMode, setDistributionMode] = useState<DistributionMode>('automatic');

  // Source mode selection
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>(
    preselectedDoc ? [preselectedDoc.id] : []
  );

  // Paper metadata
  const [subject, setSubject] = useState<string>(
    preselectedDoc?.subject || 'Data Structures and Algorithms'
  );
  const [customSubjectMode, setCustomSubjectMode] = useState(false);
  const [title, setTitle] = useState('');
  const [institutionName, setInstitutionName] = useState(profile?.institutionName || '');
  const [courseCode, setCourseCode] = useState('');
  const [classOrSemester, setClassOrSemester] = useState('BS Semester 4');
  const [examType, setExamType] = useState('Midterm Examination');
  const [examDate, setExamDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [academicLevel, setAcademicLevel] = useState<AcademicLevel>('Undergraduate');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(
    profile?.defaultDifficulty || 'Medium'
  );
  const [language, setLanguage] = useState(profile?.defaultLanguage || 'English');
  const [durationMinutes, setDurationMinutes] = useState<number>(
    profile?.defaultDurationMinutes || 90
  );
  const [totalMarks, setTotalMarks] = useState<number>(50);
  const [topicsInput, setTopicsInput] = useState(
    preselectedDoc ? preselectedDoc.detectedTopics.slice(0, 8).join(', ') : ''
  );

  // Question types & distribution slots
  const [selectedTypes, setSelectedTypes] = useState<QuestionType[]>(['mcq', 'short', 'long']);
  const [autoSlots, setAutoSlots] = useState<DistributionSlot[] | null>(null);
  const [customSlots, setCustomSlots] = useState<Record<QuestionType, { count: number; marks: number }>>({
    mcq: { count: 10, marks: 1 },
    short: { count: 5, marks: 4 },
    long: { count: 2, marks: 10 },
    numerical: { count: 2, marks: 5 },
    programming: { count: 2, marks: 8 },
    practical: { count: 2, marks: 5 },
    true_false: { count: 5, marks: 1 },
    fill_blank: { count: 5, marks: 1 },
    case_based: { count: 1, marks: 10 },
  });

  // Answer Key Options
  const [answerKeyOption, setAnswerKeyOption] = useState<'none' | 'key' | 'detailed'>('detailed');

  // Async states
  const [planning, setPlanning] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const planCacheRef = useRef<Map<string, DistributionSlot[]>>(new Map());
  const planAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      planAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (preselectedDoc) {
      setGenerationMode('source');
      setSelectedDocIds([preselectedDoc.id]);
      setSubject(preselectedDoc.subject);
      setTopicsInput(preselectedDoc.detectedTopics.slice(0, 8).join(', '));
    }
  }, [preselectedDoc]);

  const subjectProfile = useMemo(() => detectSubjectProfile(subject), [subject]);

  const selectedDocs = useMemo(
    () => documents.filter((d) => selectedDocIds.includes(d.id)),
    [documents, selectedDocIds]
  );

  // Sync subject/topics when docs are toggled in Source mode
  const toggleDocSelection = (docItem: StudyDocument) => {
    setSelectedDocIds((prev) => {
      const exists = prev.includes(docItem.id);
      const next = exists ? prev.filter((id) => id !== docItem.id) : [...prev, docItem.id];
      if (!exists && next.length === 1) {
        setSubject(docItem.subject);
        if (!topicsInput.trim()) {
          setTopicsInput(docItem.detectedTopics.slice(0, 8).join(', '));
        }
      }
      return next;
    });
    setAutoSlots(null);
  };

  const toggleQuestionType = (t: QuestionType) => {
    setSelectedTypes((prev) => {
      if (prev.includes(t)) {
        if (prev.length === 1) return prev; // require at least 1
        return prev.filter((item) => item !== t);
      }
      return [...prev, t];
    });
    setAutoSlots(null);
  };

  // Compute Custom Mode slots & validation
  const sectionLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
  const builtCustomSlots: DistributionSlot[] = useMemo(() => {
    return selectedTypes.map((t, idx) => {
      const cfg = customSlots[t];
      const count = Math.max(1, Number(cfg.count) || 1);
      const marks = Math.max(1, Number(cfg.marks) || 1);
      return {
        type: t,
        label: QUESTION_TYPE_META[t].shortLabel,
        sectionTitle: `SECTION ${sectionLetters[idx] || idx + 1} — ${QUESTION_TYPE_META[t].shortLabel.toUpperCase()}`,
        count,
        marksPerQuestion: marks,
        sectionTotalMarks: count * marks,
      };
    });
  }, [selectedTypes, customSlots]);

  const customCalculatedTotal = useMemo(
    () => builtCustomSlots.reduce((sum, s) => sum + s.sectionTotalMarks, 0),
    [builtCustomSlots]
  );
  const autoCalculatedTotal = useMemo(
    () =>
      autoSlots
        ? autoSlots.reduce((sum, s) => sum + s.count * s.marksPerQuestion, 0)
        : 0,
    [autoSlots]
  );

  const isCustomMismatch =
    distributionMode === 'custom' && Math.abs(customCalculatedTotal - totalMarks) > 0.001;
  const isAutoMismatch =
    distributionMode === 'automatic' &&
    autoSlots !== null &&
    Math.abs(autoCalculatedTotal - totalMarks) > 0.001;

  const handlePlanDistribution = async () => {
    if (planning || generating) return;
    setError(null);

    if (!subject.trim()) {
      setError('Please enter or select an academic subject.');
      return;
    }
    if (generationMode === 'source' && selectedDocs.length === 0) {
      setError('Please select at least one uploaded study document for Source-Based mode.');
      return;
    }
    if (totalMarks < 1 || totalMarks > 1000) {
      setError('Total marks must be between 1 and 1000.');
      return;
    }

    const topics = topicsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const isRegenerate = autoSlots !== null;
    const planCacheKey = JSON.stringify({
      subject: subject.trim().toLowerCase(),
      academicLevel,
      totalMarks,
      durationMinutes,
      difficulty,
      selectedTypes: [...selectedTypes].sort(),
      generationMode,
      topics: topics.map((t) => t.toLowerCase()),
      docIds: selectedDocs.map((d) => d.id).sort(),
    });

    if (!isRegenerate) {
      const cached = planCacheRef.current.get(planCacheKey);
      if (cached) {
        setAutoSlots(cached.map((slot) => ({ ...slot })));
        return;
      }
    }

    planAbortRef.current?.abort();
    const controller = new AbortController();
    planAbortRef.current = controller;

    setPlanning(true);
    try {
      const token = await getIdToken();

      const res = await fetch('/api/ai/plan-distribution', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          subject: subject.trim(),
          academicLevel,
          totalMarks,
          durationMinutes,
          difficulty,
          selectedTypes,
          generationMode,
          topics,
          sourceSummary: selectedDocs.map((d) => d.summary).join(' '),
          forceRefresh: isRegenerate,
        }),
      });

      const data = await readApiJsonOrThrow<{ slots: DistributionSlot[]; error?: string }>(
        res,
        'Failed to plan mark distribution.'
      );
      if (planCacheRef.current.size >= 20) {
        const oldestKey = planCacheRef.current.keys().next().value;
        if (oldestKey) planCacheRef.current.delete(oldestKey);
      }
      planCacheRef.current.set(
        planCacheKey,
        data.slots.map((slot) => ({ ...slot }))
      );
      setAutoSlots(data.slots);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to plan mark distribution.');
    } finally {
      setPlanning(false);
    }
  };

  const handleGeneratePaper = async () => {
    if (generating || planning || !user) return;
    setError(null);

    if (!subject.trim()) {
      setError('Please enter or select a subject.');
      return;
    }
    if (generationMode === 'source' && selectedDocs.length === 0) {
      setError('Select at least one document from your library or switch to AI Knowledge-Based Mode.');
      return;
    }

    let activeSlots: DistributionSlot[] = [];
    if (distributionMode === 'custom') {
      if (isCustomMismatch) {
        setError(
          `Marks mismatch: Custom sections sum to ${customCalculatedTotal} marks, while Total Marks is ${totalMarks}. Adjust counts/marks or update Total Marks before generating.`
        );
        return;
      }
      activeSlots = builtCustomSlots;
    } else {
      if (!autoSlots) {
        setError('Please click "Preview Smart Distribution" first so you can review the exact section marks before generating.');
        return;
      }
      if (isAutoMismatch) {
        setError(
          `Distribution sum (${autoCalculatedTotal}) does not match Total Marks (${totalMarks}). Click Regenerate Distribution or adjust marks.`
        );
        return;
      }
      activeSlots = autoSlots;
    }

    setGenerating(true);
    try {
      const token = await getIdToken();
      const topics = topicsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      let sourceTexts: Array<{ title: string; content: string }> = [];
      if (generationMode === 'source') {
        sourceTexts = await Promise.all(
          selectedDocs.map(async (d) => ({
            title: d.title,
            content: await fetchDocumentFullText(d),
          }))
        );
      }

      const paperTitle = title.trim() || `${subject.trim()} — ${examType}`;

      const res = await fetch('/api/ai/generate-paper', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: paperTitle,
          institutionName: institutionName.trim(),
          subject: subject.trim(),
          courseCode: courseCode.trim(),
          classOrSemester: classOrSemester.trim(),
          examType,
          examDate,
          academicLevel,
          difficulty,
          language,
          durationMinutes,
          totalMarks,
          generationMode,
          distributionMode,
          slots: activeSlots,
          topics,
          includeAnswerKey: answerKeyOption !== 'none',
          includeDetailedSolutions: answerKeyOption === 'detailed',
          sourceTexts,
        }),
      });

      const data = await readApiJsonOrThrow<{
        totalMarks: number;
        instructions: string[];
        sections: ExamPaper['sections'];
        error?: string;
      }>(res, 'Paper generation failed.');

      const saved = await saveNewExamPaper(user.uid, {
        title: paperTitle,
        institutionName: institutionName.trim(),
        subject: subject.trim(),
        courseCode: courseCode.trim(),
        classOrSemester: classOrSemester.trim(),
        examType,
        examDate,
        academicLevel,
        difficulty,
        language,
        durationMinutes,
        totalMarks: data.totalMarks,
        generationMode,
        distributionMode,
        sourceDocumentIds: selectedDocs.map((d) => d.id),
        sourceDocumentTitles: selectedDocs.map((d) => d.title),
        topics,
        instructions: data.instructions,
        includeAnswerKey: answerKeyOption !== 'none',
        includeDetailedSolutions: answerKeyOption === 'detailed',
        sections: data.sections,
      });

      onPaperGenerated(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate examination paper.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Examination Paper Generator
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Choose Source-Based or AI Knowledge-Based generation, configure exact mark distribution, and build a print-ready exam paper.
        </p>
      </div>

      {/* Mode Switch: Mode A vs Mode B */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => {
            setGenerationMode('source');
            setAutoSlots(null);
          }}
          className={`text-left p-5 rounded-xl border transition-all ${
            generationMode === 'source'
              ? 'bg-indigo-50/70 dark:bg-indigo-950/40 border-indigo-600 dark:border-indigo-500'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <BookOpen className="w-4 h-4 text-indigo-700 dark:text-indigo-400" />
              Mode A — Source-Based Paper
            </span>
            <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-400">
              {generationMode === 'source' ? 'Active' : 'Select'}
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">
            Generate questions anchored strictly to your uploaded PDF, DOCX, PPTX, or TXT study materials with balanced multi-chapter coverage.
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setGenerationMode('knowledge');
            setAutoSlots(null);
          }}
          className={`text-left p-5 rounded-xl border transition-all ${
            generationMode === 'knowledge'
              ? 'bg-indigo-50/70 dark:bg-indigo-950/40 border-indigo-600 dark:border-indigo-500'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <BrainCircuit className="w-4 h-4 text-indigo-700 dark:text-indigo-400" />
              Mode B — AI Subject Knowledge
            </span>
            <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-400">
              {generationMode === 'knowledge' ? 'Active' : 'Select'}
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">
            Create original, academically calibrated exam papers directly from any subject, semester, and topic list without uploading a file.
          </p>
        </button>
      </div>

      {/* Source Document Picker (Mode A) */}
      {generationMode === 'source' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Select Study Materials ({selectedDocIds.length} selected)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Questions will be derived from the selected documents below.
              </p>
            </div>
            <button
              type="button"
              onClick={onGoToDocuments}
              className="text-xs font-semibold text-indigo-700 dark:text-indigo-400 hover:underline shrink-0"
            >
              + Upload New Document
            </button>
          </div>

          {documents.length === 0 ? (
            <div className="p-6 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center space-y-2">
              <FileText className="w-7 h-7 text-slate-400 mx-auto" />
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Your Document Library is empty. Upload a study file first or use Mode B (AI Subject Knowledge).
              </p>
              <button
                type="button"
                onClick={onGoToDocuments}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg"
              >
                Go to Document Library
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-60 overflow-y-auto pr-1">
              {documents.map((d) => {
                const checked = selectedDocIds.includes(d.id);
                return (
                  <label
                    key={d.id}
                    className={`flex items-start gap-3 p-3.5 rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/30'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleDocSelection(d)}
                      className="mt-1 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {d.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {d.subject} · {d.pageCount} pages · {d.wordCount.toLocaleString()} words
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Subject & Examination Metadata */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            01. Subject & Examination Details
          </h2>
          <span className="text-xs text-indigo-700 dark:text-indigo-400 font-medium">
            Detected Domain: {subjectProfile.category}
            {subjectProfile.isMathHeavy ? ' · LaTeX Math Enabled' : ''}
            {subjectProfile.isProgrammingHeavy ? ' · Code Blocks Enabled' : ''}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Subject
              </label>
              <button
                type="button"
                onClick={() => setCustomSubjectMode((v) => !v)}
                className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-400 hover:underline"
              >
                {customSubjectMode ? 'Pick from catalog' : 'Enter custom subject'}
              </button>
            </div>
            {customSubjectMode || !ALL_SUPPORTED_SUBJECTS.includes(subject) ? (
              <input
                type="text"
                value={subject}
                onChange={(e) => {
                  setSubject(e.target.value);
                  setAutoSlots(null);
                }}
                placeholder="Enter any subject name..."
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
            ) : (
              <select
                value={subject}
                onChange={(e) => {
                  setSubject(e.target.value);
                  setAutoSlots(null);
                }}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              >
                {SUBJECT_CATEGORIES.map((cat) => (
                  <optgroup key={cat.id} label={cat.name}>
                    {cat.subjects.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Examination Title (Optional)
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={`${subject || 'Subject'} — ${examType}`}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Institution Name (Optional)
            </label>
            <input
              type="text"
              value={institutionName}
              onChange={(e) => setInstitutionName(e.target.value)}
              placeholder="e.g., National University of Sciences"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Academic Level
            </label>
            <select
              value={academicLevel}
              onChange={(e) => setAcademicLevel(e.target.value as AcademicLevel)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
            >
              {ACADEMIC_LEVELS.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {lvl}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Class / Semester & Course Code
            </label>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={classOrSemester}
                onChange={(e) => setClassOrSemester(e.target.value)}
                placeholder="Grade 12 / Sem 4"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
              <input
                type="text"
                value={courseCode}
                onChange={(e) => setCourseCode(e.target.value)}
                placeholder="CS-201"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Examination Type & Date
            </label>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={examType}
                onChange={(e) => setExamType(e.target.value)}
                className="w-full px-2.5 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              >
                <option value="Final Examination">Final Exam</option>
                <option value="Midterm Examination">Midterm Exam</option>
                <option value="Quiz Assessment">Quiz</option>
                <option value="Monthly Test">Monthly Test</option>
                <option value="Mock Examination">Mock Exam</option>
              </select>
              <input
                type="date"
                value={examDate}
                onChange={(e) => setExamDate(e.target.value)}
                className="w-full px-2.5 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Difficulty Level
            </label>
            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
            >
              <option value="Easy">Easy</option>
              <option value="Medium">Medium</option>
              <option value="Hard">Hard</option>
              <option value="Mixed">Mixed (Balanced Bloom Levels)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Examination Language
            </label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
            >
              {LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Total Marks & Duration (Minutes)
            </label>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={1}
                max={1000}
                value={totalMarks}
                onChange={(e) => {
                  setTotalMarks(Math.max(1, Number(e.target.value) || 1));
                  setAutoSlots(null);
                }}
                className="w-full px-3 py-2 text-sm tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
              <input
                type="number"
                min={5}
                max={360}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Math.max(5, Number(e.target.value) || 30))}
                className="w-full px-3 py-2 text-sm tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Chapters or Specific Topics (Comma-separated — prioritized during generation)
          </label>
          <input
            type="text"
            value={topicsInput}
            onChange={(e) => setTopicsInput(e.target.value)}
            placeholder="e.g., Binary Trees, AVL Rotations, Graph Traversal, Dijkstra's Algorithm"
            className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
          />
        </div>
      </div>

      {/* Question Types & Mark Distribution Mode */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              02. Question Types & Mark Distribution
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Select question formats and choose Automatic AI Balancing or Custom Mark Allocation.
            </p>
          </div>

          <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
            <button
              type="button"
              onClick={() => setDistributionMode('automatic')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                distributionMode === 'automatic'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Automatic Mode
            </button>
            <button
              type="button"
              onClick={() => setDistributionMode('custom')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                distributionMode === 'custom'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Custom Mode
            </button>
          </div>
        </div>

        {/* Question Type Multi-Selector */}
        <div className="flex flex-wrap gap-2">
          {QUESTION_TYPES_ORDER.map((qt) => {
            const active = selectedTypes.includes(qt);
            const recommended = subjectProfile.recommendedTypes.includes(qt);
            return (
              <button
                key={qt}
                type="button"
                onClick={() => toggleQuestionType(qt)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-indigo-700 text-white border-indigo-700'
                    : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {QUESTION_TYPE_META[qt].shortLabel}
                {recommended && !active ? ' (Recommended)' : ''}
              </button>
            );
          })}
        </div>

        {/* Automatic Mode Preview */}
        {distributionMode === 'automatic' ? (
          <div className="pt-2 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-600 dark:text-slate-300">
                PaperPilot AI calculates exact question counts and marks per question to equal <strong className="tabular-nums">{totalMarks} marks</strong>.
              </p>
              <button
                type="button"
                disabled={planning || generating}
                onClick={handlePlanDistribution}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 rounded-lg transition-colors disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${planning ? 'animate-spin' : ''}`} />
                <span>
                  {planning
                    ? 'Calculating Distribution...'
                    : autoSlots
                      ? 'Regenerate Distribution'
                      : 'Preview Smart Distribution'}
                </span>
              </button>
            </div>

            {autoSlots && (
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Section</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Questions</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Marks Each</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Section Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {autoSlots.map((slot, i) => (
                      <tr key={slot.type}>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900 dark:text-white">{slot.sectionTitle}</p>
                          {slot.rationale && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{slot.rationale}</p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={slot.count}
                            onChange={(e) => {
                              const val = Math.max(1, Number(e.target.value) || 1);
                              setAutoSlots((prev) =>
                                prev
                                  ? prev.map((item, idx) =>
                                      idx === i
                                        ? { ...item, count: val, sectionTotalMarks: val * item.marksPerQuestion }
                                        : item
                                    )
                                  : prev
                              );
                            }}
                            className="w-16 px-2 py-1 text-right tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                          />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={slot.marksPerQuestion}
                            onChange={(e) => {
                              const val = Math.max(1, Number(e.target.value) || 1);
                              setAutoSlots((prev) =>
                                prev
                                  ? prev.map((item, idx) =>
                                      idx === i
                                        ? { ...item, marksPerQuestion: val, sectionTotalMarks: item.count * val }
                                        : item
                                    )
                                  : prev
                              );
                            }}
                            className="w-16 px-2 py-1 text-right tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                          />
                        </td>
                        <td className="px-4 py-3 text-right font-bold tabular-nums text-slate-900 dark:text-white">
                          {slot.count * slot.marksPerQuestion}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800">
                    <tr>
                      <td colSpan={3} className="px-4 py-2.5 font-bold text-slate-900 dark:text-white">
                        Calculated Total vs. Requested ({totalMarks} Marks)
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-bold tabular-nums ${
                          isAutoMismatch ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {autoCalculatedTotal} / {totalMarks}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        ) : (
          /* Custom Mode Table */
          <div className="pt-2 space-y-3">
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Question Type</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Number of Questions</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Marks per Question</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Section Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {builtCustomSlots.map((slot) => (
                    <tr key={slot.type}>
                      <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                        {QUESTION_TYPE_META[slot.type].label}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={customSlots[slot.type].count}
                          onChange={(e) =>
                            setCustomSlots((prev) => ({
                              ...prev,
                              [slot.type]: {
                                ...prev[slot.type],
                                count: Math.max(1, Number(e.target.value) || 1),
                              },
                            }))
                          }
                          className="w-20 px-2 py-1 text-right tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={customSlots[slot.type].marks}
                          onChange={(e) =>
                            setCustomSlots((prev) => ({
                              ...prev,
                              [slot.type]: {
                                ...prev[slot.type],
                                marks: Math.max(1, Number(e.target.value) || 1),
                              },
                            }))
                          }
                          className="w-20 px-2 py-1 text-right tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                        />
                      </td>
                      <td className="px-4 py-3 text-right font-bold tabular-nums text-slate-900 dark:text-white">
                        {slot.sectionTotalMarks}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800">
                  <tr>
                    <td colSpan={3} className="px-4 py-2.5 font-bold text-slate-900 dark:text-white">
                      Calculated Total vs. Requested ({totalMarks} Marks)
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-bold tabular-nums ${
                        isCustomMismatch ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {customCalculatedTotal} / {totalMarks}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {isCustomMismatch && (
              <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                <span>
                  Custom distribution totals <strong>{customCalculatedTotal} marks</strong>, which differs from requested Total Marks (<strong>{totalMarks}</strong>).
                </span>
                <button
                  type="button"
                  onClick={() => setTotalMarks(customCalculatedTotal)}
                  className="font-semibold underline whitespace-nowrap shrink-0"
                >
                  Set Total Marks to {customCalculatedTotal}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Answer Key & Solutions Options + Generate CTA */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            03. Answer Key & Solutions
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Answer keys are always kept separate from the student examination paper.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[
            { id: 'none', title: 'Exam Paper Only', desc: 'Student question paper without answers' },
            { id: 'key', title: 'Paper + Answer Key', desc: 'Includes concise correct answers separately' },
            { id: 'detailed', title: 'Paper + Detailed Solutions', desc: 'Includes step-by-step math & code workings' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setAnswerKeyOption(opt.id as 'none' | 'key' | 'detailed')}
              className={`text-left p-4 rounded-xl border transition-colors ${
                answerKeyOption === opt.id
                  ? 'border-indigo-600 bg-indigo-50/60 dark:bg-indigo-950/40'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <p className="text-xs font-bold text-slate-900 dark:text-white">{opt.title}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{opt.desc}</p>
            </button>
          ))}
        </div>

        {error && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
            {distributionMode === 'automatic' && autoSlots && !isAutoMismatch ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Distribution verified ({autoCalculatedTotal} marks). Ready to generate.</span>
              </>
            ) : distributionMode === 'custom' && !isCustomMismatch ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Custom marks verified ({customCalculatedTotal} marks). Ready to generate.</span>
              </>
            ) : (
              <>
                <Sliders className="w-4 h-4 text-slate-400" />
                <span>
                  {distributionMode === 'automatic'
                    ? 'Click "Preview Smart Distribution" above before generating.'
                    : 'Align custom section totals with Total Marks before generating.'}
                </span>
              </>
            )}
          </div>

          <button
            type="button"
            disabled={generating || planning}
            onClick={handleGeneratePaper}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            {generating ? (
              <>
                <span className="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
                <span>Generating Examination Paper...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Generate Examination Paper</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
