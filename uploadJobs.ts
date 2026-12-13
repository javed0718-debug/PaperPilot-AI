import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ExtractedDocumentResult } from './documentParser';

export interface PdfOcrCheckpoint {
  numPages: number;
  maxPagesToOcr: number;
  textPageTexts: string[];
  completedOcrBatches: Record<string, string>;
}

export interface DocumentProcessingCheckpoint {
  rawText?: string;
  pageCount?: number;
  extractionMethod?: 'text' | 'ocr' | 'hybrid';
  pdfCheckpoint?: PdfOcrCheckpoint;
}

export interface UploadJobRecord {
  jobId: string;
  ownerUid: string;
  fingerprint: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  subjectHint: string;
  status: 'processing' | 'failed' | 'ready';
  lastStage: string;
  lastProgress: number;
  lastMessage: string;
  lastError?: string;
  lastErrorCode?: string;
  retryable?: boolean;
  result?: ExtractedDocumentResult;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  checkpoint: DocumentProcessingCheckpoint;
}

export interface PublicJobStatus {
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
  preserved: boolean;
  result?: ExtractedDocumentResult;
}

export class DuplicateProcessingError extends Error {
  readonly statusCode = 409;
  readonly jobId: string;
  constructor(jobId: string, message: string) {
    super(message);
    this.name = 'DuplicateProcessingError';
    this.jobId = jobId;
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JOBS_DIR = path.resolve(os.tmpdir(), 'paperpilot-upload-jobs');
const JOB_TTL_MS = 30 * 60 * 1000; // 30 minutes for preserved failed jobs
const READY_TTL_MS = 10 * 60 * 1000; // 10 minutes to retrieve/save completed job result
const MAX_JOBS_PER_USER = 6;
const MAX_TOTAL_STORE_BYTES = 150 * 1024 * 1024; // 150 MB

const jobsCache = new Map<string, UploadJobRecord>();
const lastMetadataFlushAt = new Map<string, number>();
let storeInitialized = false;
let storeDirEnsured = false;
let lastPrunedAt = 0;

const METADATA_FLUSH_THROTTLE_MS = 2_000;
const PRUNE_THROTTLE_MS = 30_000;

function ensureStoreDir(): void {
  if (storeDirEnsured) return;
  if (!fs.existsSync(JOBS_DIR)) {
    fs.mkdirSync(JOBS_DIR, { recursive: true, mode: 0o700 });
  }
  storeDirEnsured = true;
}

function resolveConfinedPath(jobId: string, ext: 'bin' | 'json'): string {
  if (!UUID_REGEX.test(jobId)) {
    throw new Error('Invalid upload job identifier.');
  }
  const candidate = path.resolve(JOBS_DIR, `${jobId}.${ext}`);
  if (!candidate.startsWith(JOBS_DIR + path.sep)) {
    throw new Error('Invalid job file path.');
  }
  return candidate;
}

function persistMetadata(record: UploadJobRecord): void {
  ensureStoreDir();
  const metaPath = resolveConfinedPath(record.jobId, 'json');
  fs.writeFileSync(metaPath, JSON.stringify(record), { mode: 0o600 });
  lastMetadataFlushAt.set(record.jobId, Date.now());
}

function removeBinFile(jobId: string): void {
  try {
    const binPath = resolveConfinedPath(jobId, 'bin');
    if (fs.existsSync(binPath)) fs.unlinkSync(binPath);
  } catch {
    // ignore cleanup errors
  }
}

function removeJobFiles(jobId: string): void {
  jobsCache.delete(jobId);
  lastMetadataFlushAt.delete(jobId);
  removeBinFile(jobId);
  try {
    const metaPath = resolveConfinedPath(jobId, 'json');
    if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
  } catch {
    // ignore cleanup errors
  }
}

function loadExistingJobsFromDisk(): void {
  if (storeInitialized) return;
  storeInitialized = true;
  ensureStoreDir();

  const now = Date.now();
  const files = fs.readdirSync(JOBS_DIR);
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    const jobId = file.slice(0, -5);
    if (!UUID_REGEX.test(jobId)) continue;
    try {
      const metaPath = resolveConfinedPath(jobId, 'json');
      const binPath = resolveConfinedPath(jobId, 'bin');
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as UploadJobRecord;
      const missingRequiredBin = parsed.status !== 'ready' && !fs.existsSync(binPath);
      if (missingRequiredBin || parsed.expiresAt <= now) {
        removeJobFiles(jobId);
        continue;
      }
      // If server restarted mid-processing, allow user to retry instead of remaining stuck
      if (parsed.status === 'processing') {
        parsed.status = 'failed';
        parsed.lastError =
          parsed.lastError ||
          'Processing was interrupted before completion. Click Retry Processing to resume.';
        parsed.lastMessage = parsed.lastError;
        parsed.retryable = true;
        persistMetadata(parsed);
      }
      jobsCache.set(parsed.jobId, parsed);
    } catch {
      removeJobFiles(jobId);
    }
  }
}

export function pruneExpiredAndExcessJobs(force = false): void {
  loadExistingJobsFromDisk();
  const now = Date.now();
  if (!force && now - lastPrunedAt < PRUNE_THROTTLE_MS) {
    return;
  }
  lastPrunedAt = now;

  for (const [jobId, job] of jobsCache.entries()) {
    if (job.expiresAt <= now) {
      removeJobFiles(jobId);
    }
  }

  // Enforce per-user cap for idle/failed/ready jobs
  const byUser = new Map<string, UploadJobRecord[]>();
  for (const job of jobsCache.values()) {
    const list = byUser.get(job.ownerUid) || [];
    list.push(job);
    byUser.set(job.ownerUid, list);
  }
  for (const list of byUser.values()) {
    if (list.length <= MAX_JOBS_PER_USER) continue;
    const evictable = list
      .filter((j) => j.status !== 'processing')
      .sort((a, b) => a.updatedAt - b.updatedAt);
    while (list.length > MAX_JOBS_PER_USER && evictable.length > 0) {
      const oldest = evictable.shift()!;
      removeJobFiles(oldest.jobId);
      const idx = list.indexOf(oldest);
      if (idx >= 0) list.splice(idx, 1);
    }
  }

  // Enforce global storage cap on preserved binary files
  let totalBytes = 0;
  for (const job of jobsCache.values()) {
    if (job.status !== 'ready') {
      totalBytes += job.sizeBytes;
    }
  }
  if (totalBytes > MAX_TOTAL_STORE_BYTES) {
    const evictable = Array.from(jobsCache.values())
      .filter((j) => j.status === 'failed')
      .sort((a, b) => a.updatedAt - b.updatedAt);
    while (totalBytes > MAX_TOTAL_STORE_BYTES && evictable.length > 0) {
      const oldest = evictable.shift()!;
      totalBytes -= oldest.sizeBytes;
      removeJobFiles(oldest.jobId);
    }
  }
}

export function computeUploadFingerprint(
  ownerUid: string,
  originalName: string,
  buffer: Buffer
): string {
  const hash = crypto.createHash('sha256');
  hash.update(ownerUid);
  hash.update(':');
  hash.update(originalName);
  hash.update(':');
  hash.update(String(buffer.length));
  hash.update(':');
  hash.update(buffer);
  return hash.digest('hex');
}

export function toPublicJobStatus(job: UploadJobRecord): PublicJobStatus {
  return {
    jobId: job.jobId,
    fileName: job.originalName,
    fileSizeBytes: job.sizeBytes,
    status: job.status,
    stage: job.lastStage,
    progress: job.lastProgress,
    message: job.lastMessage,
    error: job.lastError,
    code: job.lastErrorCode,
    retryable: job.retryable,
    preserved: job.status !== 'ready',
    result: job.status === 'ready' ? job.result : undefined,
  };
}

export function beginOrResumeUploadJob(params: {
  ownerUid: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  buffer: Buffer;
  subjectHint: string;
}): { job: UploadJobRecord; buffer: Buffer; resumed: boolean } {
  pruneExpiredAndExcessJobs(true);

  const fingerprint = computeUploadFingerprint(
    params.ownerUid,
    params.originalName,
    params.buffer
  );

  for (const existing of jobsCache.values()) {
    if (existing.ownerUid !== params.ownerUid || existing.fingerprint !== fingerprint) {
      continue;
    }

    if (existing.status === 'processing') {
      throw new DuplicateProcessingError(
        existing.jobId,
        `"${params.originalName}" is already being processed. Please wait for the current run to finish.`
      );
    }

    if (existing.status === 'ready' && existing.result) {
      return { job: existing, buffer: params.buffer, resumed: true };
    }

    // Resume preserved failed job with its existing OCR/text checkpoints
    const existingBuf = getJobBuffer(existing.jobId);
    if (!existingBuf) {
      ensureStoreDir();
      fs.writeFileSync(resolveConfinedPath(existing.jobId, 'bin'), params.buffer, { mode: 0o600 });
    }
    const now = Date.now();
    existing.status = 'processing';
    existing.subjectHint = params.subjectHint;
    existing.updatedAt = now;
    existing.expiresAt = now + JOB_TTL_MS;
    existing.lastError = undefined;
    existing.lastErrorCode = undefined;
    existing.lastMessage = `Resuming ${existing.originalName}...`;
    persistMetadata(existing);
    return { job: existing, buffer: existingBuf || params.buffer, resumed: true };
  }

  const jobId = crypto.randomUUID();
  const now = Date.now();
  const record: UploadJobRecord = {
    jobId,
    ownerUid: params.ownerUid,
    fingerprint,
    originalName: params.originalName.slice(0, 240),
    mimeType: params.mimeType || 'application/octet-stream',
    sizeBytes: params.sizeBytes,
    subjectHint: params.subjectHint,
    status: 'processing',
    lastStage: 'extracting',
    lastProgress: 12,
    lastMessage: `File preserved on server. Starting processing for ${params.originalName.slice(0, 120)}...`,
    createdAt: now,
    updatedAt: now,
    expiresAt: now + JOB_TTL_MS,
    checkpoint: {},
  };

  ensureStoreDir();
  const binPath = resolveConfinedPath(jobId, 'bin');
  fs.writeFileSync(binPath, params.buffer, { mode: 0o600 });
  persistMetadata(record);
  jobsCache.set(jobId, record);

  return { job: record, buffer: params.buffer, resumed: false };
}

export function getJobBuffer(jobId: string): Buffer | null {
  try {
    const binPath = resolveConfinedPath(jobId, 'bin');
    if (!fs.existsSync(binPath)) return null;
    return fs.readFileSync(binPath);
  } catch {
    return null;
  }
}

export function getOwnedJobStatus(jobId: string, ownerUid: string): PublicJobStatus | null {
  pruneExpiredAndExcessJobs();
  if (!UUID_REGEX.test(jobId)) return null;
  const job = jobsCache.get(jobId);
  if (!job || job.ownerUid !== ownerUid) return null;
  return toPublicJobStatus(job);
}

export function acquireRetryJob(
  jobId: string,
  ownerUid: string,
  subjectHintOverride?: string
): { job: UploadJobRecord; buffer: Buffer } | null {
  pruneExpiredAndExcessJobs();
  if (!UUID_REGEX.test(jobId)) return null;

  const job = jobsCache.get(jobId);
  if (!job || job.ownerUid !== ownerUid) {
    return null;
  }

  if (job.status === 'processing') {
    throw new DuplicateProcessingError(
      job.jobId,
      'This document is already being processed. Please wait for the current attempt to finish.'
    );
  }

  if (job.status === 'ready' && job.result) {
    return { job, buffer: Buffer.alloc(0) };
  }

  const buffer = getJobBuffer(jobId);
  if (!buffer) {
    removeJobFiles(jobId);
    return null;
  }

  const now = Date.now();
  job.status = 'processing';
  if (typeof subjectHintOverride === 'string' && subjectHintOverride.trim()) {
    job.subjectHint = subjectHintOverride.trim();
  }
  job.updatedAt = now;
  job.expiresAt = now + JOB_TTL_MS;
  job.lastError = undefined;
  job.lastErrorCode = undefined;
  job.lastMessage = `Resuming ${job.originalName} from preserved server file...`;
  persistMetadata(job);

  return { job, buffer };
}

export function updateJobProgress(
  jobId: string,
  stage: string,
  progress: number,
  checkpointPatch?: Partial<DocumentProcessingCheckpoint>,
  message?: string
): void {
  const job = jobsCache.get(jobId);
  if (!job) return;
  const stageChanged = job.lastStage !== stage;
  const now = Date.now();
  job.lastStage = stage;
  job.lastProgress = progress;
  if (message) {
    job.lastMessage = message;
  }
  job.updatedAt = now;
  job.expiresAt = now + JOB_TTL_MS;
  if (checkpointPatch) {
    job.checkpoint = {
      ...job.checkpoint,
      ...checkpointPatch,
    };
  }
  const lastFlush = lastMetadataFlushAt.get(jobId) || 0;
  if (checkpointPatch || stageChanged || now - lastFlush >= METADATA_FLUSH_THROTTLE_MS) {
    persistMetadata(job);
  }
}

export function markJobReady(jobId: string, result: ExtractedDocumentResult): void {
  const job = jobsCache.get(jobId);
  if (!job) return;
  removeBinFile(jobId);
  const now = Date.now();
  job.status = 'ready';
  job.lastStage = 'ready';
  job.lastProgress = 100;
  job.lastMessage = 'Document extracted and ready.';
  job.lastError = undefined;
  job.lastErrorCode = undefined;
  job.retryable = false;
  job.result = result;
  job.updatedAt = now;
  job.expiresAt = now + READY_TTL_MS;
  persistMetadata(job);
}

export function markJobFailed(
  jobId: string,
  errorMessage: string,
  stage?: string,
  progress?: number,
  options?: { code?: string; retryable?: boolean }
): void {
  const job = jobsCache.get(jobId);
  if (!job) return;
  job.status = 'failed';
  if (stage) job.lastStage = stage;
  if (typeof progress === 'number') job.lastProgress = progress;
  job.lastError = errorMessage;
  job.lastMessage = errorMessage;
  job.lastErrorCode = options?.code;
  job.retryable = options?.retryable ?? true;
  job.updatedAt = Date.now();
  job.expiresAt = Date.now() + JOB_TTL_MS;
  persistMetadata(job);
}

export function completeAndCleanupJob(jobId: string): void {
  removeJobFiles(jobId);
}

export function discardOwnedJob(jobId: string, ownerUid: string): boolean {
  loadExistingJobsFromDisk();
  if (!UUID_REGEX.test(jobId)) return false;
  const job = jobsCache.get(jobId);
  if (!job || job.ownerUid !== ownerUid) return false;
  if (job.status === 'processing') return false;
  removeJobFiles(jobId);
  return true;
}
