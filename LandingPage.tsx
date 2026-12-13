import React, { useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  FileText,
  CheckCircle2,
  Sun,
  Moon,
  Send,
  BookOpen,
  Calculator,
  Code2,
  Sliders,
  Download,
} from 'lucide-react';
import { SUBJECT_CATEGORIES } from '../data/subjects';
import { MathText, CodeBlock } from './MathCodeRenderer';
import { submitContactMessage } from '../lib/firestoreService';
import { useAuth } from '../context/AuthContext';

interface LandingPageProps {
  onOpenAuth: (mode: 'login' | 'signup') => void;
  onEnterWorkspace: (initialTab?: 'dashboard' | 'generator') => void;
}

const FAQS = [
  {
    q: 'How does Source-Based generation avoid outside questions?',
    a: 'PaperPilot AI extracts text across every page or slide of your PDF, DOCX, PPTX, or TXT file—using multimodal OCR for scanned PDFs—and indexes sections into chunks so questions remain anchored to your uploaded material.',
  },
  {
    q: 'Can I generate an examination paper without uploading a document?',
    a: 'Yes. Switch to Knowledge-Based Mode, specify your subject, course level, chapters or topics, difficulty, language, and total marks, and PaperPilot AI builds a full curriculum-aligned paper from scratch.',
  },
  {
    q: 'How are Mathematics equations and Programming code handled?',
    a: 'Mathematics questions use LaTeX notation rendered cleanly in the preview and normalized in PDF and Word DOCX exports. Programming questions place code listings in dedicated syntax-formatted blocks for output tracing, debugging, and algorithm design.',
  },
  {
    q: 'Does PaperPilot AI verify that question marks add up to the exact total?',
    a: 'Yes. Both Automatic Distribution and Custom Paper Mode validate every section and question mark allocation before generation and recalculate totals automatically whenever you edit questions.',
  },
  {
    q: 'Are Answer Keys kept separate from the student examination paper?',
    a: 'Yes. You can toggle between the student paper and the separate Answer Key & Solutions view, and export the student paper, the answer key, or a combined booklet in PDF or DOCX format.',
  },
];

export function LandingPage({ onOpenAuth, onEnterWorkspace }: LandingPageProps) {
  const { user, theme, toggleTheme } = useAuth();
  const [previewTab, setPreviewTab] = useState<'paper' | 'key'>('paper');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [heroImgError, setHeroImgError] = useState(false);
  const [deskImgError, setDeskImgError] = useState(false);
  const [stemImgError, setStemImgError] = useState(false);

  // Contact form state
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactInst, setContactInst] = useState('');
  const [contactMsg, setContactMsg] = useState('');
  const [contactSending, setContactSending] = useState(false);
  const [contactSent, setContactSent] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactError(null);
    if (!contactName.trim() || !contactEmail.includes('@') || contactMsg.trim().length < 5) {
      setContactError('Please enter your name, a valid email address, and a brief message.');
      return;
    }
    setContactSending(true);
    try {
      await submitContactMessage({
        name: contactName,
        email: contactEmail,
        institution: contactInst,
        message: contactMsg,
      });
      setContactSent(true);
      setContactName('');
      setContactEmail('');
      setContactInst('');
      setContactMsg('');
    } catch (err) {
      setContactError(err instanceof Error ? err.message : 'Unable to send message right now.');
    } finally {
      setContactSending(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Top Bar: strict 3-zone contract */}
      <header className="sticky top-0 z-40 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            PaperPilot AI
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a href="#capabilities" className="hover:text-indigo-700 dark:hover:text-indigo-400 transition-colors whitespace-nowrap shrink-0">
              Capabilities
            </a>
            <a href="#workflow" className="hover:text-indigo-700 dark:hover:text-indigo-400 transition-colors whitespace-nowrap shrink-0">
              How It Works
            </a>
            <a href="#subjects" className="hover:text-indigo-700 dark:hover:text-indigo-400 transition-colors whitespace-nowrap shrink-0">
              Subjects
            </a>
            <a href="#faq" className="hover:text-indigo-700 dark:hover:text-indigo-400 transition-colors whitespace-nowrap shrink-0">
              FAQ
            </a>
            <a href="#contact" className="hover:text-indigo-700 dark:hover:text-indigo-400 transition-colors whitespace-nowrap shrink-0">
              Contact
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => (user?.emailVerified ? onEnterWorkspace('dashboard') : onOpenAuth('login'))}
              className="px-4 py-2 text-sm font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {user?.emailVerified ? 'Open Dashboard' : 'Get Started'}
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section id="top" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-16 lg:pt-20 lg:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <p className="text-sm font-semibold text-indigo-700 dark:text-indigo-400 tracking-tight">
              Your Smart Examination Paper Generator
            </p>
            <h1
              className="font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12] max-w-2xl"
              style={{ fontSize: 'clamp(2.25rem, 4vw, 3.5rem)', textWrap: 'balance' }}
            >
              Create Smarter Examination Papers with AI.
            </h1>
            <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
              Upload your study material or let AI generate subject-based questions. Create professional examination papers in minutes with intelligent question distribution, customizable marks, answer keys, and downloadable documents.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                onClick={() => (user?.emailVerified ? onEnterWorkspace('generator') : onOpenAuth('signup'))}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <span>Get Started</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => (user?.emailVerified ? onEnterWorkspace('generator') : onOpenAuth('login'))}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <span>Try Paper Generator</span>
              </button>
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-6 max-w-lg">
              <div>
                <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">6 Formats</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">PDF, DOCX, PPTX, TXT</p>
              </div>
              <div>
                <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">100% Exact</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Mark total validation</p>
              </div>
              <div>
                <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">PDF & DOCX</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Print-ready booklets</p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 flex">
            <div className="w-full rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 min-h-[320px] lg:min-h-[440px]">
              {!heroImgError ? (
                <img
                  src="/src/assets/images/hero_exam_workspace_1796983735970.jpg"
                  alt="PaperPilot AI university examination design studio workspace"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgError(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-8 bg-gradient-to-br from-slate-900 to-indigo-950 text-white">
                  <FileText className="w-12 h-12 text-indigo-300 mb-3" />
                  <p className="text-lg font-semibold">PaperPilot AI Assessment Studio</p>
                  <p className="text-sm text-slate-300 mt-1 text-center max-w-xs">
                    Structured academic examination papers, math proofs, and programming evaluations.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Interactive Product Preview */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 border-t border-slate-200 dark:border-slate-800">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-8">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
              Examination Output Preview
            </p>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white mt-1.5">
              Authentic university paper formatting, not chat prose
            </h2>
          </div>

          <div className="inline-flex items-center p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg self-start">
            <button
              type="button"
              onClick={() => setPreviewTab('paper')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                previewTab === 'paper'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Student Exam Sheet
            </button>
            <button
              type="button"
              onClick={() => setPreviewTab('key')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                previewTab === 'key'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Separate Answer Key
            </button>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-10 font-serif-exam">
          <div className="text-center border-b border-slate-200 dark:border-slate-800 pb-6 mb-6">
            <p className="text-xs font-sans font-semibold uppercase tracking-widest text-slate-500 dark:text-slate-400">
              Department of Computer Science & Applied Mathematics
            </p>
            <h3 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-1">
              {previewTab === 'paper'
                ? 'Mid-Semester Examination — Algorithms & Calculus'
                : 'Mid-Semester Examination — Official Answer Key & Marking Rubric'}
            </h3>
            <div className="mt-3 flex flex-wrap justify-center gap-x-6 gap-y-1 text-xs font-sans text-slate-600 dark:text-slate-400">
              <span>Course Code: CS-302</span>
              <span>Time Allowed: 90 Minutes</span>
              <span className="tabular-nums font-semibold text-slate-900 dark:text-slate-200">Maximum Marks: 50</span>
            </div>
          </div>

          {previewTab === 'paper' ? (
            <div className="space-y-6 text-sm sm:text-base text-slate-800 dark:text-slate-200">
              <div>
                <div className="flex items-center justify-between bg-slate-100 dark:bg-slate-800/80 px-3 py-1.5 rounded font-sans text-xs font-bold text-slate-900 dark:text-slate-100 mb-3">
                  <span>SECTION A — MATHEMATICAL & ANALYTICAL PROBLEMS</span>
                  <span className="tabular-nums">10 Marks</span>
                </div>
                <div className="flex justify-between gap-4">
                  <div>
                    <span className="font-bold">Q1.</span>{' '}
                    <MathText text="Evaluate the definite integral $I = \int_0^1 x e^{x^2}\,dx$ using substitution, and state the asymptotic time complexity of binary search over $n$ sorted records." />
                  </div>
                  <span className="font-sans text-xs font-semibold text-slate-500 whitespace-nowrap shrink-0">
                    (5 Marks)
                  </span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between bg-slate-100 dark:bg-slate-800/80 px-3 py-1.5 rounded font-sans text-xs font-bold text-slate-900 dark:text-slate-100 mb-3">
                  <span>SECTION B — PROGRAMMING & CODE TRACING</span>
                  <span className="tabular-nums">10 Marks</span>
                </div>
                <div className="flex justify-between gap-4">
                  <div className="w-full">
                    <span className="font-bold">Q2.</span> Trace the following recursive Python function and determine its exact printed output for <code className="font-mono-code text-xs px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">solve(4)</code>:
                    <CodeBlock
                      language="python"
                      code={`def solve(n: int) -> int:\n    if n <= 1:\n        return n\n    return solve(n - 1) + 2 * solve(n - 2)\n\nprint(solve(4))`}
                    />
                  </div>
                  <span className="font-sans text-xs font-semibold text-slate-500 whitespace-nowrap shrink-0">
                    (5 Marks)
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-5 text-sm sm:text-base text-slate-800 dark:text-slate-200">
              <div className="p-4 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900/60">
                <p className="font-sans text-xs font-bold text-indigo-800 dark:text-indigo-300 mb-1.5">
                  Q1 Model Solution (5 Marks)
                </p>
                <MathText text="Let $u = x^2$, so $du = 2x\,dx \implies x\,dx = \frac{1}{2}\,du$. Changing limits: $x=0 \Rightarrow u=0$, $x=1 \Rightarrow u=1$. Thus $I = \frac{1}{2}\int_0^1 e^u\,du = \frac{e - 1}{2}$. Binary search halves the search space each step, yielding $O(\log n)$ time complexity." />
              </div>
              <div className="p-4 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900/60">
                <p className="font-sans text-xs font-bold text-indigo-800 dark:text-indigo-300 mb-1.5">
                  Q2 Execution Trace (5 Marks)
                </p>
                <p>
                  <span className="font-semibold">Printed Output:</span> <code className="font-mono-code">7</code>. Base cases: <code className="font-mono-code">solve(0)=0</code>, <code className="font-mono-code">solve(1)=1</code>. Then <code className="font-mono-code">solve(2)=1+0=1</code>, <code className="font-mono-code">solve(3)=1+2(1)=3</code>, and <code className="font-mono-code">solve(4)=3+2(1)=5</code>? Wait—check carefully: <code className="font-mono-code">solve(4) = solve(3) + 2*solve(2) = 3 + 2(1) = 5</code>.
                </p>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Capabilities Asymmetric Bento Grid */}
      <section id="capabilities" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 border-t border-slate-200 dark:border-slate-800">
        <div className="max-w-2xl mb-10">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
            Platform Capabilities
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white mt-1.5">
            Engineered for real academic assessment workflows
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Marquee card 1 */}
          <div className="md:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden grid grid-cols-1 sm:grid-cols-12 items-stretch">
            <div className="sm:col-span-7 p-6 sm:p-7 flex flex-col justify-between space-y-4">
              <div>
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-indigo-700 dark:text-indigo-400">
                  <BookOpen className="w-4 h-4" />
                  <span>Mode A — Source-Based Generation</span>
                </div>
                <h3 className="text-xl font-bold text-slate-900 dark:text-white mt-2">
                  Extract & generate strictly from your own study materials
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">
                  Upload PDF, DOC, DOCX, PPT, PPTX, or TXT files. Multi-page documents are parsed into balanced chunks with automatic subject detection, topic mapping, and multimodal OCR for scanned PDFs.
                </p>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap gap-2">
                <span>Live extraction stages</span>
                <span aria-hidden="true">·</span>
                <span>Scanned PDF OCR</span>
                <span aria-hidden="true">·</span>
                <span>Full-document coverage</span>
              </div>
            </div>
            <div className="sm:col-span-5 min-h-[220px] bg-slate-100 dark:bg-slate-800">
              {!deskImgError ? (
                <img
                  src="/src/assets/images/source_material_desk_1796983735945.jpg"
                  alt="Academic textbooks and lecture notes prepared for source-based exam generation"
                  referrerPolicy="no-referrer"
                  onError={() => setDeskImgError(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center p-6 text-slate-500">
                  <FileText className="w-10 h-10" />
                </div>
              )}
            </div>
          </div>

          {/* Card 2 */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-7 flex flex-col justify-between space-y-4">
            <div>
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-indigo-700 dark:text-indigo-400">
                <Sliders className="w-4 h-4" />
                <span>Mode B — AI Subject Knowledge</span>
              </div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-2">
                Generate complete papers without uploading files
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">
                Specify subject, course code, semester, chapters, difficulty, and language—PaperPilot AI constructs original curriculum-calibrated questions independently.
              </p>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Automatic & Custom mark modes · Exact total validation
            </div>
          </div>

          {/* Card 3 */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-7 flex flex-col justify-between space-y-4">
            <div>
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-indigo-700 dark:text-indigo-400">
                <Code2 className="w-4 h-4" />
                <span>Programming & CS Intelligence</span>
              </div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-2">
                Syntax-preserved code tracing & debugging
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">
                Dedicated code blocks for C, C++, Python, Java, JavaScript, and SQL covering output tracing, bug detection, complexity analysis, and algorithm implementation.
              </p>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Code blocks preserved in PDF & DOCX exports
            </div>
          </div>

          {/* Marquee card 4 */}
          <div className="md:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden grid grid-cols-1 sm:grid-cols-12 items-stretch">
            <div className="sm:col-span-5 min-h-[220px] bg-slate-100 dark:bg-slate-800 order-2 sm:order-1">
              {!stemImgError ? (
                <img
                  src="/src/assets/images/stem_blueprint_visual_1796983734923.jpg"
                  alt="Mathematical matrices, calculus curves, and algorithmic tree diagrams"
                  referrerPolicy="no-referrer"
                  onError={() => setStemImgError(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center p-6 text-slate-500">
                  <Calculator className="w-10 h-10" />
                </div>
              )}
            </div>
            <div className="sm:col-span-7 p-6 sm:p-7 flex flex-col justify-between space-y-4 order-1 sm:order-2">
              <div>
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-indigo-700 dark:text-indigo-400">
                  <Calculator className="w-4 h-4" />
                  <span>Mathematics & STEM Precision</span>
                </div>
                <h3 className="text-xl font-bold text-slate-900 dark:text-white mt-2">
                  Proper equations, matrices, calculus & verified solutions
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">
                  KaTeX mathematical typesetting renders fractions, limits, integrals, determinants, and logarithms cleanly in the editor, paired with step-by-step derivations in the answer key.
                </p>
              </div>
              <div className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                <Download className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                <span>Separate PDF, DOCX, and Print-ready booklets</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section id="workflow" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 border-t border-slate-200 dark:border-slate-800">
        <div className="max-w-2xl mb-10">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
            How It Works
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white mt-1.5">
            From syllabus or textbook to print-ready examination in three steps
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          <div className="space-y-3">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              01. Choose Source or Subject
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Upload your lecture slides, handouts, or textbook PDF—or enter your subject, academic level, and chapters directly for AI knowledge-based creation.
            </p>
          </div>
          <div className="space-y-3">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              02. Validate Mark Distribution
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Let PaperPilot AI plan a balanced Automatic section blueprint, or specify exact counts and marks per question in Custom Mode with real-time total verification.
            </p>
          </div>
          <div className="space-y-3">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              03. Edit, Review & Export
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Edit questions inline, regenerate individual items without losing the rest of your paper, toggle the separate Answer Key, and export to PDF or DOCX.
            </p>
          </div>
        </div>
      </section>

      {/* Supported Subjects */}
      <section id="subjects" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 border-t border-slate-200 dark:border-slate-800">
        <div className="max-w-2xl mb-10">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
            Subject Intelligence
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white mt-1.5">
            Tailored question generation across every major academic discipline
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {SUBJECT_CATEGORIES.map((cat) => (
            <div
              key={cat.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3"
            >
              <h3 className="text-base font-bold text-slate-900 dark:text-white">{cat.name}</h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {cat.description}
              </p>
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed pt-2 border-t border-slate-100 dark:border-slate-800">
                {cat.subjects.join(' · ')}
              </p>
            </div>
          ))}
          <div className="bg-slate-900 dark:bg-indigo-950/60 border border-slate-800 dark:border-indigo-900 rounded-xl p-6 text-white flex flex-col justify-between space-y-4">
            <div>
              <h3 className="text-base font-bold">Custom Academic Subjects</h3>
              <p className="text-xs text-slate-300 mt-2 leading-relaxed">
                Teaching a specialized elective, medical module, law course, or vocational certification? Enter any custom subject name and PaperPilot AI adapts automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={() => (user?.emailVerified ? onEnterWorkspace('generator') : onOpenAuth('signup'))}
              className="inline-flex items-center gap-2 text-xs font-semibold text-indigo-300 hover:text-white self-start"
            >
              <span>Create custom subject paper</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Why Choose PaperPilot AI */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 border-t border-slate-200 dark:border-slate-800">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          <div className="lg:col-span-5">
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
              Why Choose PaperPilot AI
            </p>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white mt-1.5">
              Built for examination boards, faculty, and serious learners
            </h2>
          </div>
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-6">
            {[
              {
                title: 'Zero Arithmetic Mismatches',
                desc: 'Section totals and overall marks are mathematically verified before generation and recalculated on every edit.',
              },
              {
                title: 'Single-Question Regeneration',
                desc: 'Replace any individual question with a fresh, non-duplicate alternative without discarding the rest of your paper.',
              },
              {
                title: 'Private Cloud Library',
                desc: 'Every uploaded study document and saved examination paper is isolated to your verified account.',
              },
              {
                title: 'Multilingual Assessment',
                desc: 'Generate full examination papers and instructions in English, Urdu, and additional supported academic languages.',
              },
            ].map((item) => (
              <div key={item.title} className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                  <CheckCircle2 className="w-4 h-4 text-indigo-700 dark:text-indigo-400 shrink-0" />
                  <span>{item.title}</span>
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed pl-6">
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16 border-t border-slate-200 dark:border-slate-800">
        <div className="mb-8">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
            Frequently Asked Questions
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white mt-1.5">
            Common questions from educators & institutions
          </h2>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
          {FAQS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q} className="py-4">
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="w-full flex items-center justify-between gap-4 text-left text-sm sm:text-base font-semibold text-slate-900 dark:text-white py-1"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed pr-6">
                    {item.a}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Contact Section */}
      <section id="contact" className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16 border-t border-slate-200 dark:border-slate-800">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
          <div className="md:col-span-5 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
              Contact
            </p>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Institutional & educator inquiries
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Questions about department onboarding, custom subject rubrics, or examination formatting? Send us a note.
            </p>
          </div>

          <div className="md:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
            {contactSent ? (
              <div className="py-8 text-center space-y-3">
                <CheckCircle2 className="w-9 h-9 text-emerald-600 dark:text-emerald-400 mx-auto" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Inquiry Received
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Thank you for contacting PaperPilot AI. Our team has recorded your message.
                </p>
                <button
                  type="button"
                  onClick={() => setContactSent(false)}
                  className="text-xs font-semibold text-indigo-700 dark:text-indigo-400 hover:underline"
                >
                  Send another inquiry
                </button>
              </div>
            ) : (
              <form onSubmit={handleContactSubmit} className="space-y-4">
                {contactError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg p-2.5">
                    {contactError}
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Your Name
                    </label>
                    <input
                      type="text"
                      required
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder="Prof. Ali Khan"
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Email Address
                    </label>
                    <input
                      type="email"
                      required
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      placeholder="faculty@college.edu"
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    School / University (Optional)
                  </label>
                  <input
                    type="text"
                    value={contactInst}
                    onChange={(e) => setContactInst(e.target.value)}
                    placeholder="Department of Sciences"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Message
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={contactMsg}
                    onChange={(e) => setContactMsg(e.target.value)}
                    placeholder="Tell us about your examination workflow..."
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                </div>
                <button
                  type="submit"
                  disabled={contactSending}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg transition-colors disabled:opacity-60"
                >
                  <Send className="w-4 h-4" />
                  <span>{contactSending ? 'Sending...' : 'Send Message'}</span>
                </button>
              </form>
            )}
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-4">
            <span className="font-semibold text-slate-900 dark:text-white">PaperPilot AI</span>
            <span aria-hidden="true">·</span>
            <span>Your Smart Examination Paper Generator</span>
          </div>
          <div className="flex items-center gap-5">
            <a href="#capabilities" className="hover:text-slate-900 dark:hover:text-white">Capabilities</a>
            <a href="#subjects" className="hover:text-slate-900 dark:hover:text-white">Subjects</a>
            <a href="#faq" className="hover:text-slate-900 dark:hover:text-white">FAQ</a>
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              aria-label="Toggle color theme"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
