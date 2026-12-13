import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { AI_CONFIG, formatGeminiError } from './server/aiConfig';
import { requireAuth } from './server/auth';
import { processUploadedDocument, type ExtractionProgress } from './server/documentParser';
import {
  acquireRetryJob,
  beginOrResumeUploadJob,
  discardOwnedJob,
  DuplicateProcessingError,
  getOwnedJobStatus,
  markJobFailed,
  markJobReady,
  toPublicJobStatus,
  type UploadJobRecord,
  updateJobProgress,
} from './server/uploadJobs';
import {
  generateFullPaper,
  planPaperDistribution,
  regenerateSingleQuestion,
} from './server/aiEngine';
import type {
  DifficultyLevel,
  DistributionMode,
  DistributionSlot,
  GenerationMode,
  QuestionType,
} from './src/types';

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

app.set('trust proxy', 1);
app.use(express.json({ limit: '15mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25MB limit
  },
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'PaperPilot AI API',
    aiConfigured: Boolean(process.env.GEMINI_API_KEY),
    aiModel: AI_CONFIG.model,
    aiFallbackModel: AI_CONFIG.fallbackModel,
  });
});

const activeJobRuns = new Set<string>();

function startBackgroundExtractionJob(job: UploadJobRecord, buffer: Buffer): void {
  if (activeJobRuns.has(job.jobId)) {
    return;
  }
  activeJobRuns.add(job.jobId);

  let lastStage = job.lastStage || 'extracting';
  let lastProgress = job.lastProgress || 12;

  void (async () => {
    try {
      const result = await processUploadedDocument(
        {
          originalname: job.originalName,
          size: job.sizeBytes,
          buffer,
          mimetype: job.mimeType,
        },
        job.subjectHint,
        (progress: ExtractionProgress) => {
          lastStage = progress.stage;
          lastProgress = progress.progress;
          updateJobProgress(
            job.jobId,
            progress.stage,
            progress.progress,
            undefined,
            progress.message
          );
        },
        {
          checkpoint: job.checkpoint,
          onCheckpoint: (patch) => {
            updateJobProgress(job.jobId, lastStage, lastProgress, patch);
          },
        }
      );

      markJobReady(job.jobId, result);
    } catch (err) {
      const formatted = formatGeminiError(err, 'document');
      markJobFailed(job.jobId, formatted.message, lastStage, lastProgress, {
        code: formatted.code,
        retryable: formatted.retryable,
      });
    } finally {
      activeJobRuns.delete(job.jobId);
    }
  })();
}

// Upload study material, preserve file safely, and start extraction asynchronously
app.post('/api/documents/extract', requireAuth, upload.single('file'), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'No study document file was uploaded.' });
    return;
  }
  if (!req.user?.uid) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const subjectHint = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';

  try {
    const { job, buffer } = beginOrResumeUploadJob({
      ownerUid: req.user.uid,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      sizeBytes: req.file.size,
      buffer: req.file.buffer,
      subjectHint,
    });

    if (job.status === 'ready' && job.result) {
      res.status(200).json(toPublicJobStatus(job));
      return;
    }

    startBackgroundExtractionJob(job, buffer);
    res.status(202).json(toPublicJobStatus(job));
  } catch (err) {
    if (err instanceof DuplicateProcessingError) {
      const existing = getOwnedJobStatus(err.jobId, req.user.uid);
      if (existing) {
        res.status(202).json(existing);
        return;
      }
      res.status(err.statusCode).json({ error: err.message, jobId: err.jobId });
      return;
    }
    const formatted = formatGeminiError(err, 'document');
    res.status(formatted.status).json({
      error: formatted.message,
      code: formatted.code,
      retryable: formatted.retryable,
      ...(formatted.upstreamStatus ? { upstreamStatus: formatted.upstreamStatus } : {}),
    });
  }
});

// Retry an existing preserved upload job without re-uploading the file
app.post('/api/documents/retry/:jobId', requireAuth, (req, res) => {
  if (!req.user?.uid) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const rawJobId = req.params.jobId;
  const jobId = Array.isArray(rawJobId) ? rawJobId[0] : rawJobId;
  const subjectHint = typeof req.body?.subject === 'string' ? req.body.subject.trim() : undefined;

  try {
    const acquired = acquireRetryJob(jobId, req.user.uid, subjectHint);
    if (!acquired) {
      res.status(404).json({
        error: 'Preserved upload job was not found or has expired. Please select the file again.',
        code: 'JOB_NOT_FOUND',
      });
      return;
    }

    if (acquired.job.status === 'ready' && acquired.job.result) {
      res.status(200).json(toPublicJobStatus(acquired.job));
      return;
    }

    startBackgroundExtractionJob(acquired.job, acquired.buffer);
    res.status(202).json(toPublicJobStatus(acquired.job));
  } catch (err) {
    if (err instanceof DuplicateProcessingError) {
      const existing = getOwnedJobStatus(err.jobId, req.user.uid);
      if (existing) {
        res.status(202).json(existing);
        return;
      }
      res.status(err.statusCode).json({ error: err.message, jobId: err.jobId });
      return;
    }
    const formatted = formatGeminiError(err, 'document');
    res.status(formatted.status).json({
      error: formatted.message,
      code: formatted.code,
      retryable: formatted.retryable,
      ...(formatted.upstreamStatus ? { upstreamStatus: formatted.upstreamStatus } : {}),
    });
  }
});

// Poll extraction progress, error state, or final extracted document payload
app.get('/api/documents/jobs/:jobId', requireAuth, (req, res) => {
  if (!req.user?.uid) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  const rawJobId = req.params.jobId;
  const jobId = Array.isArray(rawJobId) ? rawJobId[0] : rawJobId;
  const status = getOwnedJobStatus(jobId, req.user.uid);
  if (!status) {
    res.status(404).json({
      error: 'Preserved upload job was not found or has expired.',
      code: 'JOB_NOT_FOUND',
    });
    return;
  }
  res.json(status);
});

app.delete('/api/documents/jobs/:jobId', requireAuth, (req, res) => {
  if (!req.user?.uid) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const rawJobId = req.params.jobId;
  const jobId = Array.isArray(rawJobId) ? rawJobId[0] : rawJobId;
  const removed = discardOwnedJob(jobId, req.user.uid);
  res.json({ ok: removed });
});

app.post('/api/ai/plan-distribution', requireAuth, async (req, res) => {
  try {
    const body = req.body as {
      subject?: string;
      academicLevel?: string;
      totalMarks?: number;
      durationMinutes?: number;
      difficulty?: DifficultyLevel;
      selectedTypes?: QuestionType[];
      generationMode?: GenerationMode;
      topics?: string[];
      sourceSummary?: string;
      forceRefresh?: boolean;
    };

    if (!body.subject || !body.selectedTypes || body.selectedTypes.length === 0) {
      res.status(400).json({ error: 'Subject and at least one question type are required.' });
      return;
    }

    const totalMarks = Number(body.totalMarks);
    if (!Number.isFinite(totalMarks) || totalMarks < 1 || totalMarks > 1000) {
      res.status(400).json({ error: 'Total marks must be a number between 1 and 1000.' });
      return;
    }

    const slots = await planPaperDistribution({
      subject: body.subject.trim(),
      academicLevel: body.academicLevel || 'Undergraduate',
      totalMarks,
      durationMinutes: Number(body.durationMinutes) || 90,
      difficulty: body.difficulty || 'Medium',
      selectedTypes: body.selectedTypes,
      generationMode: body.generationMode || 'knowledge',
      topics: Array.isArray(body.topics) ? body.topics : [],
      sourceSummary: body.sourceSummary,
      forceRefresh: Boolean(body.forceRefresh),
    });

    res.json({ slots, totalMarks });
  } catch (err) {
    const formatted = formatGeminiError(err, 'ai');
    res.status(formatted.status).json({
      error: formatted.message,
      code: formatted.code,
      retryable: formatted.retryable,
      ...(formatted.upstreamStatus ? { upstreamStatus: formatted.upstreamStatus } : {}),
    });
  }
});

app.post('/api/ai/generate-paper', requireAuth, async (req, res) => {
  try {
    const body = req.body as {
      title?: string;
      institutionName?: string;
      subject?: string;
      courseCode?: string;
      classOrSemester?: string;
      examType?: string;
      examDate?: string;
      academicLevel?: string;
      difficulty?: DifficultyLevel;
      language?: string;
      durationMinutes?: number;
      totalMarks?: number;
      generationMode?: GenerationMode;
      distributionMode?: DistributionMode;
      slots?: DistributionSlot[];
      topics?: string[];
      includeAnswerKey?: boolean;
      includeDetailedSolutions?: boolean;
      sourceTexts?: Array<{ title: string; content: string }>;
    };

    if (!body.subject || !Array.isArray(body.slots) || body.slots.length === 0) {
      res.status(400).json({ error: 'Subject and section mark distribution are required.' });
      return;
    }

    const totalMarks = Number(body.totalMarks);
    const calculatedTotal = body.slots.reduce(
      (sum, s) => sum + Number(s.count) * Number(s.marksPerQuestion),
      0
    );

    if (Math.abs(calculatedTotal - totalMarks) > 0.001) {
      res.status(400).json({
        error: `Marks mismatch: Configured sections total ${calculatedTotal} marks, which does not match requested Total Marks (${totalMarks}). Please adjust your mark distribution.`,
      });
      return;
    }

    const generated = await generateFullPaper({
      title: body.title?.trim() || `${body.subject} Examination`,
      institutionName: body.institutionName?.trim() || '',
      subject: body.subject.trim(),
      courseCode: body.courseCode?.trim() || '',
      classOrSemester: body.classOrSemester?.trim() || '',
      examType: body.examType?.trim() || 'Final Examination',
      examDate: body.examDate?.trim() || '',
      academicLevel: body.academicLevel || 'Undergraduate',
      difficulty: body.difficulty || 'Medium',
      language: body.language || 'English',
      durationMinutes: Number(body.durationMinutes) || 90,
      totalMarks,
      generationMode: body.generationMode || 'knowledge',
      distributionMode: body.distributionMode || 'automatic',
      slots: body.slots,
      topics: Array.isArray(body.topics) ? body.topics : [],
      includeAnswerKey: Boolean(body.includeAnswerKey),
      includeDetailedSolutions: Boolean(body.includeDetailedSolutions),
      sourceTexts: Array.isArray(body.sourceTexts) ? body.sourceTexts : [],
    });

    res.json(generated);
  } catch (err) {
    const formatted = formatGeminiError(err, 'ai');
    res.status(formatted.status).json({
      error: formatted.message,
      code: formatted.code,
      retryable: formatted.retryable,
      ...(formatted.upstreamStatus ? { upstreamStatus: formatted.upstreamStatus } : {}),
    });
  }
});

app.post('/api/ai/regenerate-question', requireAuth, async (req, res) => {
  try {
    const body = req.body as {
      subject?: string;
      academicLevel?: string;
      difficulty?: DifficultyLevel;
      language?: string;
      questionType?: QuestionType;
      marks?: number;
      currentQuestionText?: string;
      existingQuestionTexts?: string[];
      customInstruction?: string;
      includeDetailedSolutions?: boolean;
      sourceExcerpt?: string;
    };

    if (!body.subject || !body.questionType || !body.currentQuestionText) {
      res.status(400).json({ error: 'Subject, question type, and current question text are required.' });
      return;
    }

    const question = await regenerateSingleQuestion({
      subject: body.subject,
      academicLevel: body.academicLevel || 'Undergraduate',
      difficulty: body.difficulty || 'Medium',
      language: body.language || 'English',
      questionType: body.questionType,
      marks: Number(body.marks) || 1,
      currentQuestionText: body.currentQuestionText,
      existingQuestionTexts: Array.isArray(body.existingQuestionTexts) ? body.existingQuestionTexts : [],
      customInstruction: body.customInstruction,
      includeDetailedSolutions: Boolean(body.includeDetailedSolutions),
      sourceExcerpt: body.sourceExcerpt,
    });

    res.json({ question });
  } catch (err) {
    const formatted = formatGeminiError(err, 'ai');
    res.status(formatted.status).json({
      error: formatted.message,
      code: formatted.code,
      retryable: formatted.retryable,
      ...(formatted.upstreamStatus ? { upstreamStatus: formatted.upstreamStatus } : {}),
    });
  }
});

// Guarantee any unknown /api/* route returns JSON 404 rather than falling through to SPA HTML
app.use('/api', (_req, res) => {
  res.status(404).json({
    error: 'API endpoint not found.',
    code: 'API_NOT_FOUND',
  });
});

// Structured JSON error handler for body-parser, multer, and API middleware failures
app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({
      error: 'File exceeds the 25 MB upload limit. Please upload a smaller file.',
      code: 'LIMIT_FILE_SIZE',
    });
    return;
  }
  if (
    err instanceof SyntaxError &&
    'status' in err &&
    (err as { status?: number }).status === 400 &&
    'body' in err
  ) {
    res.status(400).json({
      error: 'Invalid JSON request payload.',
      code: 'INVALID_JSON',
    });
    return;
  }
  if (req.originalUrl.startsWith('/api')) {
    const formatted = formatGeminiError(err, 'ai');
    res.status(formatted.status).json({
      error: formatted.message,
      code: formatted.code,
      retryable: formatted.retryable,
    });
    return;
  }
  next(err);
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PaperPilot AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
