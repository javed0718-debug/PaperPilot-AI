import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  Search,
  FileText,
  Trash2,
  Eye,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  X,
  RotateCcw,
  ExternalLink,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  deleteStudyDocument,
  saveExtractedDocument,
} from '../lib/firestoreService';
import {
  isPreviewAuthRedirectResponse,
  parseJsonSafely,
  PreviewAuthRedirectError,
} from '../utils/safeFetchJson';
import type { StudyDocument } from '../types';

interface DocumentLibraryProps {
  documents: StudyDocument[];
  loading: boolean;
  onDocumentsChanged: () => Promise<void>;
  onGenerateFromDocument: (doc: StudyDocument) => void;
}

interface UploadStatus {
  stage: string;
  message: string;
  progress: number;
}

interface PreservedUploadJob {
  jobId: string;
  fileName: string;
  fileSizeBytes: number;
}

interface StoredPendingJob extends PreservedUploadJob {
  uid: string;
}

interface JobStatusApiResponse {
  jobId: string;
  fileName: string;
  fileSizeBytes: number;
  status: 'processing' | 'failed' | 'ready';
  stage: string;
  progress: number;
  message: string;
  error?: string;
  code?: string;
  retryable?: boolean;
  preserved?: boolean;
  result?: Parameters<typeof saveExtractedDocument>[1];
}

const PENDING_JOB_STORAGE_KEY = 'paperpilot_pending_upload_job';

function formatFriendlyRequestError(err: unknown, fallback: string): string {
  if (err instanceof PreviewAuthRedirectError) {
    return err.message;
  }
  const raw = err instanceof Error ? err.message : String(err || '');
  if (
    raw === 'Failed to fetch' ||
    raw.includes('NetworkError') ||
    raw.includes('Load failed')
  ) {
    return 'Network connection to the processing server was temporarily interrupted. Please click Retry Processing to continue.';
  }
  return raw || fallback;
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchWithNetworkRetry(
  input: RequestInfo | URL,
  init: RequestInit,
  signal: AbortSignal,
  attempts = 2
): Promise<Response> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const res = await fetch(input, {
        credentials: 'same-origin',
        redirect: 'manual',
        ...init,
        signal,
      });
      if (isPreviewAuthRedirectResponse(res)) {
        throw new PreviewAuthRedirectError();
      }
      return res;
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === 'AbortError') ||
        err instanceof PreviewAuthRedirectError
      ) {
        throw err;
      }
      lastError = err;
      if (i < attempts - 1) {
        await sleepAbortable(1000 * (i + 1), signal);
      }
    }
  }
  throw lastError;
}

export function DocumentLibrary({
  documents,
  loading,
  onDocumentsChanged,
  onGenerateFromDocument,
}: DocumentLibraryProps) {
  const { user, getIdToken } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const processingLockRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const onDocumentsChangedRef = useRef(onDocumentsChanged);
  const getIdTokenRef = useRef(getIdToken);
  onDocumentsChangedRef.current = onDocumentsChanged;
  getIdTokenRef.current = getIdToken;

  const [subjectHint, setSubjectHint] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preservedJob, setPreservedJob] = useState<PreservedUploadJob | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<UploadStatus | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [previewAuthBlocked, setPreviewAuthBlocked] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [inspectDoc, setInspectDoc] = useState<StudyDocument | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<StudyDocument | null>(null);
  const [deleting, setDeleting] = useState(false);

  const persistPendingJob = useCallback(
    (job: PreservedUploadJob | null) => {
      setPreservedJob(job);
      try {
        if (job && user?.uid) {
          const payload: StoredPendingJob = { ...job, uid: user.uid };
          sessionStorage.setItem(PENDING_JOB_STORAGE_KEY, JSON.stringify(payload));
        } else {
          sessionStorage.removeItem(PENDING_JOB_STORAGE_KEY);
        }
      } catch {
        // ignore storage restrictions
      }
    },
    [user?.uid]
  );

  const cleanupServerJob = useCallback(
    async (jobId: string) => {
      if (!user?.uid) return;
      try {
        const token = await getIdTokenRef.current();
        await fetch(`/api/documents/jobs/${encodeURIComponent(jobId)}`, {
          method: 'DELETE',
          credentials: 'same-origin',
          redirect: 'manual',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // ignore background cleanup failures
      }
    },
    [user?.uid]
  );

  const finalizeExtractedDocument = useCallback(
    async (
      extractedPayload: Parameters<typeof saveExtractedDocument>[1],
      jobId?: string
    ) => {
      if (!user?.uid) return;
      if (
        !extractedPayload ||
        !extractedPayload.extractedText ||
        extractedPayload.extractedText.trim().length < 20
      ) {
        throw new Error('Document extraction finished without valid readable content.');
      }

      setUploadStatus({
        stage: 'saving',
        message: 'Saving extracted study content to your private library...',
        progress: 96,
      });

      await saveExtractedDocument(user.uid, extractedPayload);
      await onDocumentsChangedRef.current();

      if (jobId) {
        void cleanupServerJob(jobId);
      }

      setUploadStatus({
        stage: 'ready',
        message: `"${extractedPayload.title}" ready (${extractedPayload.pageCount} pages, ${extractedPayload.wordCount} words).`,
        progress: 100,
      });
      setSubjectHint('');
      setSelectedFile(null);
      persistPendingJob(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    },
    [cleanupServerJob, persistPendingJob, user?.uid]
  );

  const pollJobUntilComplete = useCallback(
    async (jobId: string, signal: AbortSignal) => {
      let transientPollFailures = 0;
      const maxTransientPollFailures = 6;
      let pollCount = 0;

      while (!signal.aborted) {
        try {
          pollCount++;
          const token = await getIdTokenRef.current();
          const res = await fetch(`/api/documents/jobs/${encodeURIComponent(jobId)}`, {
            method: 'GET',
            credentials: 'same-origin',
            redirect: 'manual',
            headers: {
              Authorization: `Bearer ${token}`,
              'Cache-Control': 'no-store',
            },
            signal,
          });

          if (isPreviewAuthRedirectResponse(res)) {
            throw new PreviewAuthRedirectError();
          }

          const parsed = await parseJsonSafely<
            JobStatusApiResponse & { error?: string; code?: string }
          >(res);

          if (parsed.isPreviewAuthRedirect) {
            throw new PreviewAuthRedirectError(parsed.errorMessage);
          }

          if (!res.ok) {
            const errBody: Partial<JobStatusApiResponse & { error?: string; code?: string }> =
              parsed.data || {};
            if (res.status === 502 || res.status === 503 || res.status === 504) {
              throw new Error(`Temporary status check error (${res.status})`);
            }
            if (res.status === 404 && errBody.code === 'JOB_NOT_FOUND') {
              persistPendingJob(null);
            }
            throw new Error(
              parsed.errorMessage ||
                errBody.error ||
                `Could not check processing status (${res.status}).`
            );
          }

          if (!parsed.data) {
            throw new Error(parsed.errorMessage || 'Could not read processing status.');
          }

          transientPollFailures = 0;
          const jobData = parsed.data;

          if (jobData.status === 'ready') {
            if (!jobData.result) {
              throw new Error('Processing finished without extracted document content.');
            }
            await finalizeExtractedDocument(jobData.result, jobData.jobId);
            return;
          }

          if (jobData.status === 'failed') {
            const errorMsg =
              jobData.error || jobData.message || 'Document processing failed.';
            const stoppedProgress =
              typeof jobData.progress === 'number' ? jobData.progress : 12;
            setUploadStatus({
              stage: 'error',
              message: `Paused at ${stoppedProgress}% — ${errorMsg}`,
              progress: stoppedProgress,
            });
            throw new Error(errorMsg);
          }

          const nextStage = jobData.stage || 'extracting';
          const nextMessage = jobData.message || 'Processing document...';
          const nextProgress =
            typeof jobData.progress === 'number' ? jobData.progress : 12;

          setUploadStatus((prev) =>
            prev &&
            prev.stage === nextStage &&
            prev.message === nextMessage &&
            prev.progress === nextProgress
              ? prev
              : {
                  stage: nextStage,
                  message: nextMessage,
                  progress: nextProgress,
                }
          );

          const pollDelayMs =
            nextStage === 'ocr' || nextStage === 'analyzing'
              ? pollCount > 4
                ? 1500
                : 1100
              : pollCount > 3
                ? 1100
                : 700;
          await sleepAbortable(pollDelayMs, signal);
        } catch (err) {
          if (
            (err instanceof DOMException && err.name === 'AbortError') ||
            err instanceof PreviewAuthRedirectError
          ) {
            throw err;
          }
          const msg = err instanceof Error ? err.message : String(err);
          const isTransientNetwork =
            msg === 'Failed to fetch' ||
            msg.includes('NetworkError') ||
            msg.includes('Load failed') ||
            msg.includes('Temporary status check error');

          if (isTransientNetwork && transientPollFailures < maxTransientPollFailures) {
            transientPollFailures++;
            setUploadStatus((prev) => ({
              stage: prev?.stage || 'extracting',
              message: `Temporary connection hiccup — checking processing status (${transientPollFailures}/${maxTransientPollFailures})...`,
              progress: prev?.progress ?? 12,
            }));
            await sleepAbortable(1200 * transientPollFailures, signal);
            continue;
          }

          throw err;
        }
      }
    },
    [finalizeExtractedDocument, persistPendingJob]
  );

  // Restore preserved upload job status on mount if user switches tabs or reloads
  useEffect(() => {
    if (!user?.uid) return;
    let savedRaw: string | null = null;
    try {
      savedRaw = sessionStorage.getItem(PENDING_JOB_STORAGE_KEY);
    } catch {
      savedRaw = null;
    }
    if (!savedRaw) return;

    let saved: StoredPendingJob | null = null;
    try {
      saved = JSON.parse(savedRaw) as StoredPendingJob;
    } catch {
      return;
    }

    if (!saved || saved.uid !== user.uid || !saved.jobId) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;

    void (async () => {
      try {
        const token = await getIdTokenRef.current();
        const res = await fetch(
          `/api/documents/jobs/${encodeURIComponent(saved.jobId)}`,
          {
            method: 'GET',
            credentials: 'same-origin',
            redirect: 'manual',
            headers: {
              Authorization: `Bearer ${token}`,
              'Cache-Control': 'no-store',
            },
            signal: controller.signal,
          }
        );

        if (isPreviewAuthRedirectResponse(res)) {
          throw new PreviewAuthRedirectError();
        }

        const parsed = await parseJsonSafely<JobStatusApiResponse & { error?: string }>(res);
        if (parsed.isPreviewAuthRedirect) {
          throw new PreviewAuthRedirectError(parsed.errorMessage);
        }
        if (!res.ok || !parsed.data) {
          if (res.status === 404) {
            persistPendingJob(null);
          }
          return;
        }

        const jobData = parsed.data;
        setPreservedJob({
          jobId: jobData.jobId,
          fileName: jobData.fileName,
          fileSizeBytes: jobData.fileSizeBytes,
        });

        if (jobData.status === 'ready' && jobData.result) {
          if (processingLockRef.current) return;
          processingLockRef.current = true;
          setUploading(true);
          await finalizeExtractedDocument(jobData.result, jobData.jobId);
          processingLockRef.current = false;
          setUploading(false);
        } else if (jobData.status === 'processing') {
          if (processingLockRef.current) return;
          processingLockRef.current = true;
          setUploading(true);
          setUploadStatus({
            stage: jobData.stage,
            message: jobData.message,
            progress: jobData.progress,
          });
          await pollJobUntilComplete(jobData.jobId, controller.signal);
          processingLockRef.current = false;
          setUploading(false);
        } else if (jobData.status === 'failed') {
          const errorMsg =
            jobData.error || jobData.message || 'Document processing failed.';
          setUploadError(errorMsg);
          setUploadStatus({
            stage: 'error',
            message: `Paused at ${jobData.progress}% — ${errorMsg}`,
            progress: jobData.progress,
          });
        }
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          processingLockRef.current = false;
          setUploading(false);
          if (err instanceof PreviewAuthRedirectError) {
            setPreviewAuthBlocked(true);
          }
          setUploadError(formatFriendlyRequestError(err, 'Failed to resume document job.'));
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [finalizeExtractedDocument, persistPendingJob, pollJobUntilComplete, user?.uid]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const uniqueSubjects = useMemo(
    () => Array.from(new Set(documents.map((d) => d.subject))).sort(),
    [documents]
  );

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return documents.filter((d) => {
      const matchesSubject = subjectFilter === 'all' || d.subject === subjectFilter;
      const matchesSearch =
        !q ||
        d.title.toLowerCase().includes(q) ||
        d.fileName.toLowerCase().includes(q) ||
        d.subject.toLowerCase().includes(q) ||
        d.detectedTopics.some((t) => t.toLowerCase().includes(q));
      return matchesSubject && matchesSearch;
    });
  }, [documents, searchQuery, subjectFilter]);

  const handleUpload = async (fileToProcess: File) => {
    if (!user || processingLockRef.current) return;
    processingLockRef.current = true;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setSelectedFile(fileToProcess);
    persistPendingJob(null);
    setUploading(true);
    setUploadError(null);
    setPreviewAuthBlocked(false);
    setUploadStatus({
      stage: 'uploading',
      message: `Uploading ${fileToProcess.name}...`,
      progress: 8,
    });

    try {
      const token = await getIdToken();
      const formData = new FormData();
      formData.append('file', fileToProcess);
      if (subjectHint.trim()) {
        formData.append('subject', subjectHint.trim());
      }

      const response = await fetchWithNetworkRetry(
        '/api/documents/extract',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: formData,
        },
        controller.signal,
        2
      );

      const parsed = await parseJsonSafely<
        JobStatusApiResponse & { error?: string; jobId?: string }
      >(response);

      if (parsed.isPreviewAuthRedirect) {
        throw new PreviewAuthRedirectError(parsed.errorMessage);
      }

      if (!response.ok) {
        const errBody: Partial<JobStatusApiResponse & { error?: string; jobId?: string }> =
          parsed.data || {};
        if (errBody.jobId) {
          persistPendingJob({
            jobId: errBody.jobId,
            fileName: fileToProcess.name,
            fileSizeBytes: fileToProcess.size,
          });
        }
        throw new Error(
          parsed.errorMessage || errBody.error || `Upload failed with status ${response.status}`
        );
      }

      if (!parsed.data || !parsed.data.jobId) {
        throw new Error(parsed.errorMessage || 'Server did not return a valid upload job ID.');
      }
      const jobData = parsed.data;

      persistPendingJob({
        jobId: jobData.jobId,
        fileName: jobData.fileName || fileToProcess.name,
        fileSizeBytes: jobData.fileSizeBytes || fileToProcess.size,
      });

      if (jobData.status === 'ready' && jobData.result) {
        await finalizeExtractedDocument(jobData.result, jobData.jobId);
        return;
      }

      setUploadStatus({
        stage: jobData.stage || 'extracting',
        message: jobData.message || `Processing ${fileToProcess.name}...`,
        progress: typeof jobData.progress === 'number' ? jobData.progress : 12,
      });

      await pollJobUntilComplete(jobData.jobId, controller.signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      const isPreviewRedirect = err instanceof PreviewAuthRedirectError;
      setPreviewAuthBlocked(isPreviewRedirect);
      const message = formatFriendlyRequestError(err, 'Document extraction failed.');
      setUploadError(message);
      setUploadStatus((prev) =>
        prev && prev.stage !== 'ready'
          ? {
              stage: 'error',
              message: isPreviewRedirect
                ? `Preview authorization required (${prev.progress}%) — open Preview in a new tab to continue.`
                : `Processing paused at ${prev.progress}% — ${message}`,
              progress: prev.progress,
            }
          : {
              stage: 'error',
              message,
              progress: prev?.progress ?? 0,
            }
      );
    } finally {
      processingLockRef.current = false;
      setUploading(false);
    }
  };

  const handleRetryPreserved = async () => {
    if (!user || processingLockRef.current) return;

    // If no preserved server jobId exists, fall back to selectedFile if available
    if (!preservedJob) {
      if (selectedFile) {
        await handleUpload(selectedFile);
      }
      return;
    }

    processingLockRef.current = true;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setUploading(true);
    setUploadError(null);
    setPreviewAuthBlocked(false);
    setUploadStatus((prev) => ({
      stage: 'extracting',
      message: `Resuming ${preservedJob.fileName} without re-uploading...`,
      progress: prev && prev.progress > 0 && prev.progress < 100 ? prev.progress : 12,
    }));

    try {
      const token = await getIdToken();
      const response = await fetchWithNetworkRetry(
        `/api/documents/retry/${encodeURIComponent(preservedJob.jobId)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            subject: subjectHint.trim() || undefined,
          }),
        },
        controller.signal,
        2
      );

      const parsed = await parseJsonSafely<
        JobStatusApiResponse & { error?: string; code?: string }
      >(response);

      if (parsed.isPreviewAuthRedirect) {
        throw new PreviewAuthRedirectError(parsed.errorMessage);
      }

      if (!response.ok) {
        const errBody: Partial<JobStatusApiResponse & { error?: string; code?: string }> =
          parsed.data || {};
        // If server restarted and the preserved temp job expired, transparently re-upload selectedFile
        if (response.status === 404 && errBody.code === 'JOB_NOT_FOUND' && selectedFile) {
          processingLockRef.current = false;
          persistPendingJob(null);
          await handleUpload(selectedFile);
          return;
        }
        throw new Error(
          parsed.errorMessage || errBody.error || `Retry failed with status ${response.status}`
        );
      }

      if (!parsed.data) {
        throw new Error(parsed.errorMessage || 'Retry response did not contain valid job data.');
      }
      const jobData = parsed.data;
      if (jobData.status === 'ready' && jobData.result) {
        await finalizeExtractedDocument(jobData.result, jobData.jobId);
        return;
      }

      setUploadStatus({
        stage: jobData.stage || 'extracting',
        message: jobData.message || `Resuming ${preservedJob.fileName}...`,
        progress: typeof jobData.progress === 'number' ? jobData.progress : 12,
      });

      await pollJobUntilComplete(jobData.jobId, controller.signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      const isPreviewRedirect = err instanceof PreviewAuthRedirectError;
      setPreviewAuthBlocked(isPreviewRedirect);
      const message = formatFriendlyRequestError(err, 'Document processing retry failed.');
      setUploadError(message);
      setUploadStatus((prev) =>
        prev && prev.stage !== 'ready'
          ? {
              stage: 'error',
              message: isPreviewRedirect
                ? `Preview authorization required (${prev.progress}%) — open Preview in a new tab to continue.`
                : `Processing paused at ${prev.progress}% — ${message}`,
              progress: prev.progress,
            }
          : {
              stage: 'error',
              message,
              progress: prev?.progress ?? 0,
            }
      );
    } finally {
      processingLockRef.current = false;
      setUploading(false);
    }
  };

  const handleDiscardPreserved = async () => {
    if (uploading) return;
    const jobIdToDiscard = preservedJob?.jobId;
    persistPendingJob(null);
    setSelectedFile(null);
    setUploadError(null);
    setPreviewAuthBlocked(false);
    setUploadStatus(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (jobIdToDiscard) {
      await cleanupServerJob(jobIdToDiscard);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete || !user) return;
    setDeleting(true);
    try {
      await deleteStudyDocument(confirmDelete.id, confirmDelete.title, confirmDelete.subject, user.uid);
      await onDocumentsChanged();
      setConfirmDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Document Library
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Upload textbooks, lecture slides, or handouts (PDF, DOC, DOCX, PPT, PPTX, TXT). Scanned PDFs automatically run AI OCR.
        </p>
      </div>

      {/* Upload Box */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Subject Hint (Optional — auto-detected if blank)
            </label>
            <input
              type="text"
              value={subjectHint}
              onChange={(e) => setSubjectHint(e.target.value)}
              placeholder="e.g., Data Structures, Calculus II, Physics"
              disabled={uploading}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
            />
          </div>

          <div className="md:col-span-7 flex flex-wrap items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.doc,.docx,.ppt,.pptx,.txt"
              className="hidden"
              disabled={uploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleUpload(file);
              }}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg transition-colors disabled:opacity-60"
            >
              <Upload className="w-4 h-4" />
              <span>{uploading ? 'Processing Document...' : 'Select & Upload Study Material'}</span>
            </button>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Max 25 MB · PDF, DOCX, PPTX, DOC, PPT, TXT
            </span>
          </div>
        </div>

        {uploadStatus && (
          <div
            className={`p-4 rounded-lg border space-y-2 ${
              uploadStatus.stage === 'error'
                ? 'bg-rose-50/60 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900'
                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
            }`}
          >
            <div className="flex items-center justify-between gap-3 text-xs font-medium">
              <span className="flex items-center gap-2 text-slate-800 dark:text-slate-200 min-w-0">
                {uploadStatus.stage === 'ready' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : uploadStatus.stage === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
                ) : (
                  <span className="w-3.5 h-3.5 shrink-0 rounded-full border-2 border-indigo-600 border-t-transparent animate-spin inline-block" />
                )}
                <span className="truncate">{uploadStatus.message}</span>
              </span>
              <span className="tabular-nums text-slate-500 shrink-0">{uploadStatus.progress}%</span>
            </div>
            <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  uploadStatus.stage === 'error'
                    ? 'bg-rose-600'
                    : uploadStatus.stage === 'ready'
                      ? 'bg-emerald-600'
                      : 'bg-indigo-700'
                }`}
                style={{ width: `${uploadStatus.progress}%` }}
              />
            </div>
          </div>
        )}

        {uploadError && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <div className="space-y-1">
                <p className="font-medium">{uploadError}</p>
                {(preservedJob || selectedFile) && (
                  <p className="text-rose-700/90 dark:text-rose-300/90">
                    Preserved file:{' '}
                    <span className="font-semibold">
                      {preservedJob?.fileName || selectedFile?.name}
                    </span>{' '}
                    — {previewAuthBlocked
                      ? 'open Preview in a new tab to authorize your session, then click Retry Processing.'
                      : preservedJob
                        ? 'click Retry Processing to resume on the server without re-uploading.'
                        : 'click Retry Processing to re-submit.'}
                  </p>
                )}
              </div>
            </div>
            {(previewAuthBlocked || preservedJob || selectedFile) && !uploading && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {previewAuthBlocked && (
                  <a
                    href={typeof window !== 'undefined' ? window.location.href : '/'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white font-semibold transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Preview in New Tab</span>
                  </a>
                )}
                {(preservedJob || selectedFile) && (
                  <>
                    <button
                      type="button"
                      onClick={handleRetryPreserved}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Retry Processing</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDiscardPreserved}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/40 font-medium transition-colors"
                    >
                      Discard
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by document title, topic, or filename..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
          />
        </div>
        <select
          value={subjectFilter}
          onChange={(e) => setSubjectFilter(e.target.value)}
          className="px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
        >
          <option value="all">All Subjects ({documents.length})</option>
          {uniqueSubjects.map((subj) => (
            <option key={subj} value={subj}>
              {subj}
            </option>
          ))}
        </select>
      </div>

      {/* Document List */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
          ))}
        </div>
      ) : filteredDocs.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
          <FileText className="w-9 h-9 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-900 dark:text-white">
            {documents.length === 0 ? 'No study documents uploaded yet' : 'No matching documents found'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Upload a lecture PDF, Word document, or PowerPoint slide deck above to begin.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredDocs.map((docItem) => (
            <div
              key={docItem.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                      {docItem.title}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {docItem.subject} · {docItem.fileType.toUpperCase()} · {docItem.pageCount} pages ·{' '}
                      <span className="tabular-nums">{docItem.wordCount.toLocaleString()}</span> words ·{' '}
                      {docItem.extractionMethod === 'ocr'
                        ? 'OCR Extracted'
                        : docItem.extractionMethod === 'hybrid'
                          ? 'Hybrid OCR'
                          : 'Text Extracted'}
                    </p>
                  </div>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                  {docItem.summary}
                </p>

                {docItem.detectedTopics.length > 0 && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    Topics: {docItem.detectedTopics.slice(0, 5).join(' · ')}
                  </p>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setInspectDoc(docItem)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Inspect</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(docItem)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => onGenerateFromDocument(docItem)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Generate Paper</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Inspect Document Modal */}
      {inspectDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                  {inspectDoc.title}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {inspectDoc.fileName} · {inspectDoc.subject} · {inspectDoc.pageCount} pages
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectDoc(null)}
                className="p-2 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-5 text-sm">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  AI Content Summary
                </h4>
                <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{inspectDoc.summary}</p>
              </div>
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Detected Topics & Chapters
                </h4>
                <p className="text-slate-700 dark:text-slate-300">
                  {inspectDoc.detectedTopics.join(' · ')}
                </p>
              </div>
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Extracted Text Preview
                </h4>
                <pre className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono-code whitespace-pre-wrap max-h-72 overflow-y-auto text-slate-800 dark:text-slate-200">
                  {inspectDoc.extractedText.slice(0, 12000)}
                  {inspectDoc.extractedText.length > 12000 ? '\n\n[Truncated in preview — full chunks are indexed for paper generation]' : ''}
                </pre>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setInspectDoc(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = inspectDoc;
                  setInspectDoc(null);
                  onGenerateFromDocument(target);
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg"
              >
                Generate Paper from This Document
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Delete Study Document?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Are you sure you want to permanently remove <span className="font-semibold">{confirmDelete.title}</span> from your library? Existing generated papers using it will remain saved.
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDelete}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg disabled:opacity-60"
              >
                {deleting ? 'Deleting...' : 'Delete Document'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
