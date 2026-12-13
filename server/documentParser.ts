import { type GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { PDFDocument } from 'pdf-lib';
import {
  AI_CONFIG,
  callWithModelFallback,
  ClientCancelledError,
  getAiClient,
  sleepWithAbort,
  supportsThinkingLevel,
} from './aiConfig';
import type { DocumentProcessingCheckpoint, PdfOcrCheckpoint } from './uploadJobs';

export interface ExtractionProgress {
  stage: 'uploading' | 'extracting' | 'ocr' | 'chunking' | 'analyzing' | 'ready' | 'error';
  message: string;
  progress: number;
  currentPage?: number;
  totalPages?: number;
  jobId?: string;
}

export interface ParsedChunk {
  chunkIndex: number;
  pageRange: string;
  content: string;
}

export interface ExtractedDocumentResult {
  title: string;
  fileName: string;
  fileType: 'pdf' | 'doc' | 'docx' | 'ppt' | 'pptx' | 'txt';
  fileSizeBytes: number;
  subject: string;
  detectedTopics: string[];
  pageCount: number;
  wordCount: number;
  extractionMethod: 'text' | 'ocr' | 'hybrid';
  summary: string;
  extractedText: string;
  chunks: ParsedChunk[];
}

export interface DocumentProcessInput {
  originalname: string;
  size: number;
  buffer: Buffer;
  mimetype?: string;
}

export interface ProcessDocumentOptions {
  checkpoint?: DocumentProcessingCheckpoint;
  onCheckpoint?: (patch: Partial<DocumentProcessingCheckpoint>) => void;
  signal?: AbortSignal;
  aiClient?: GoogleGenAI;
}

function countWords(text: string): number {
  let count = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const isSpace =
      code === 32 ||
      code === 10 ||
      code === 13 ||
      code === 9 ||
      code === 11 ||
      code === 12 ||
      code === 160;
    if (isSpace) {
      inWord = false;
    } else if (!inWord) {
      inWord = true;
      count++;
    }
  }
  return count;
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (true) {
        const idx = nextIndex++;
        if (idx >= items.length) return;
        results[idx] = await worker(items[idx], idx);
      }
    })
  );

  return results;
}

function detectExtension(fileName: string): 'pdf' | 'doc' | 'docx' | 'ppt' | 'pptx' | 'txt' {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (ext === 'pdf' || ext === 'doc' || ext === 'docx' || ext === 'ppt' || ext === 'pptx' || ext === 'txt') {
    return ext;
  }
  throw new Error(`Unsupported file format ".${ext}". Supported formats: PDF, DOC, DOCX, PPT, PPTX, TXT.`);
}

async function extractTextFromPdf(
  buffer: Buffer,
  onProgress: (p: ExtractionProgress) => void,
  options: ProcessDocumentOptions
): Promise<{ pageTexts: string[]; pageCount: number; method: 'text' | 'ocr' | 'hybrid' }> {
  const existingPdfCheckpoint = options.checkpoint?.pdfCheckpoint;
  let numPages: number;
  let pageTexts: string[];

  if (existingPdfCheckpoint && existingPdfCheckpoint.textPageTexts.length > 0) {
    numPages = existingPdfCheckpoint.numPages;
    pageTexts = [...existingPdfCheckpoint.textPageTexts];
    onProgress({
      stage: 'extracting',
      message: `Resuming PDF processing (${numPages} pages detected)...`,
      progress: 45,
      totalPages: numPages,
    });
  } else {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      disableFontFace: true,
    });

    const pdfDoc = await loadingTask.promise;
    numPages = pdfDoc.numPages;
    pageTexts = new Array<string>(numPages).fill('');
    let completedPages = 0;
    let lastReportedProgress = -1;

    try {
      const pageNumbers = Array.from({ length: numPages }, (_, idx) => idx + 1);
      await runWithConcurrency(pageNumbers, Math.min(6, Math.max(1, numPages)), async (pageNum, idx) => {
        if (options.signal?.aborted) {
          throw new ClientCancelledError();
        }
        const page = await pdfDoc.getPage(pageNum);
        try {
          const textContent = await page.getTextContent();
          const parts: string[] = [];
          for (const item of textContent.items) {
            if ('str' in item && item.str) {
              parts.push(item.str);
            }
          }
          pageTexts[idx] = parts.join(' ').replace(/\s+/g, ' ').trim();
        } finally {
          if (typeof page.cleanup === 'function') {
            page.cleanup();
          }
        }

        completedPages++;
        const nextProgress = Math.min(45, 15 + Math.round((completedPages / Math.max(1, numPages)) * 30));
        if (nextProgress !== lastReportedProgress || completedPages === numPages) {
          lastReportedProgress = nextProgress;
          onProgress({
            stage: 'extracting',
            message: `Extracting text from PDF (${completedPages}/${numPages} pages)...`,
            progress: nextProgress,
            currentPage: completedPages,
            totalPages: numPages,
          });
        }
      });
    } finally {
      await loadingTask.destroy().catch(() => {});
    }
  }

  const totalChars = pageTexts.reduce((acc, t) => acc + t.length, 0);
  const avgCharsPerPage = totalChars / Math.max(1, numPages);

  // If sparse text (< 80 chars/page avg), trigger Gemini multimodal OCR on PDF batches
  if (avgCharsPerPage < 80) {
    const maxPagesToOcr = existingPdfCheckpoint?.maxPagesToOcr ?? Math.min(numPages, AI_CONFIG.ocrMaxPages);
    const completedOcrBatches: Record<string, string> = {
      ...(existingPdfCheckpoint?.completedOcrBatches || {}),
    };

    const checkpointState: PdfOcrCheckpoint = {
      numPages,
      maxPagesToOcr,
      textPageTexts: pageTexts,
      completedOcrBatches,
    };
    options.onCheckpoint?.({ pdfCheckpoint: checkpointState });

    const ai = options.aiClient ?? getAiClient();
    const srcDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const batchSize = AI_CONFIG.ocrBatchSize;

    const batches: Array<{ index: number; start: number; end: number }> = [];
    for (let start = 0, index = 0; start < maxPagesToOcr; start += batchSize, index++) {
      batches.push({
        index,
        start,
        end: Math.min(start + batchSize, maxPagesToOcr),
      });
    }

    const cachedCount = batches.filter((b) => Boolean(completedOcrBatches[String(b.index)])).length;
    onProgress({
      stage: 'ocr',
      message:
        cachedCount > 0
          ? `Resuming AI OCR from saved progress (${cachedCount}/${batches.length} batches already completed)...`
          : `Scanned or image-based PDF detected. Running AI OCR across ${maxPagesToOcr} pages...`,
      progress: 48 + Math.round((cachedCount / Math.max(1, batches.length)) * 28),
      totalPages: numPages,
    });

    const runOcrSlice = async (
      sliceIndices: number[],
      sliceLabel: string,
      batchStartProgress: number,
      batchEndPage: number
    ): Promise<string> => {
      const subDoc = await PDFDocument.create();
      const copied = await subDoc.copyPages(srcDoc, sliceIndices);
      copied.forEach((p) => subDoc.addPage(p));
      const subBytes = await subDoc.save();

      // If a multi-page scanned PDF slice exceeds 4.5MB, process 1 page at a time to prevent 503 overload
      if (sliceIndices.length > 1 && subBytes.length > 4_500_000) {
        const perPageTexts: string[] = [];
        for (const singleIdx of sliceIndices) {
          const pageLabel = `page ${singleIdx + 1}`;
          const singleText = await runOcrSlice([singleIdx], pageLabel, batchStartProgress, batchEndPage);
          perPageTexts.push(singleText);
          if (AI_CONFIG.ocrInterBatchDelayMs > 0) {
            await sleepWithAbort(AI_CONFIG.ocrInterBatchDelayMs, options.signal);
          }
        }
        return perPageTexts.join('\n\n');
      }

      const base64Pdf = Buffer.from(subBytes).toString('base64');
      const response = await callWithModelFallback({
        primaryModel: AI_CONFIG.ocrModel,
        fallbackModel: AI_CONFIG.fallbackModel,
        invoke: (modelName, attemptSignal) =>
          ai.models.generateContent({
            model: modelName,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'application/pdf',
                    data: base64Pdf,
                  },
                },
                {
                  text:
                    `Transcribe ALL readable text, headings, definitions, tables, code snippets, and mathematical formulas from these PDF pages (${sliceLabel}). ` +
                    `Format mathematical formulas using LaTeX ($...$ or $$...$$) and code using fenced code blocks. Preserve page markers like [Page X]. ` +
                    `If a page genuinely contains no readable text, state [No readable text on Page X].`,
                },
              ],
            },
            config: {
              abortSignal: attemptSignal,
            },
          }),
        retryOptions: {
          maxRetries: AI_CONFIG.maxOcrRetries,
          timeoutMs: AI_CONFIG.requestTimeoutMs,
          signal: options.signal,
          onRetry: (info) => {
            onProgress({
              stage: 'ocr',
              message: `AI service temporarily busy (${info.reason}) on ${sliceLabel}. Retrying (${info.attempt}/${info.maxRetries} in ${(info.delayMs / 1000).toFixed(1)}s)...`,
              progress: batchStartProgress,
              currentPage: batchEndPage,
              totalPages: numPages,
            });
          },
        },
        onFallback: (fallbackModel) => {
          onProgress({
            stage: 'ocr',
            message: `Primary OCR model busy — switching to backup model (${fallbackModel}) for ${sliceLabel}...`,
            progress: batchStartProgress,
            currentPage: batchEndPage,
            totalPages: numPages,
          });
        },
      });

      const text = (response.text || '').trim();
      if (!text) {
        throw new Error(
          `AI OCR returned empty output for ${sliceLabel}. Your file has been preserved — please retry.`
        );
      }
      return text;
    };

    const pendingBatches = batches.filter((b) => !completedOcrBatches[String(b.index)]);
    let completedCount = batches.length - pendingBatches.length;

    if (pendingBatches.length > 0) {
      const ocrConcurrency = Math.min(2, pendingBatches.length);
      let nextPendingIdx = 0;

      await Promise.all(
        Array.from({ length: ocrConcurrency }, async (_, workerIdx) => {
          if (workerIdx > 0) {
            await sleepWithAbort(150 * workerIdx, options.signal);
          }

          while (true) {
            const pIdx = nextPendingIdx++;
            if (pIdx >= pendingBatches.length) return;
            const batch = pendingBatches[pIdx];
            const batchKey = String(batch.index);

            if (options.signal?.aborted) {
              throw new ClientCancelledError();
            }

            const batchStartProgress =
              48 + Math.round((completedCount / Math.max(1, batches.length)) * 28);

            onProgress({
              stage: 'ocr',
              message: `Running AI OCR on pages ${batch.start + 1}–${batch.end} of ${numPages}...`,
              progress: batchStartProgress,
              currentPage: batch.end,
              totalPages: numPages,
            });

            const pageIndices = Array.from(
              { length: batch.end - batch.start },
              (_, idx) => batch.start + idx
            );
            const chunkText = await runOcrSlice(
              pageIndices,
              `pages ${batch.start + 1}–${batch.end}`,
              batchStartProgress,
              batch.end
            );

            completedOcrBatches[batchKey] = chunkText;
            completedCount++;
            const batchDoneProgress =
              48 + Math.round((completedCount / Math.max(1, batches.length)) * 28);

            options.onCheckpoint?.({
              pdfCheckpoint: {
                numPages,
                maxPagesToOcr,
                textPageTexts: pageTexts,
                completedOcrBatches: { ...completedOcrBatches },
              },
            });

            onProgress({
              stage: 'ocr',
              message: `Completed AI OCR for pages ${batch.start + 1}–${batch.end} of ${numPages}.`,
              progress: batchDoneProgress,
              currentPage: batch.end,
              totalPages: numPages,
            });

            if (nextPendingIdx < pendingBatches.length && AI_CONFIG.ocrInterBatchDelayMs > 0) {
              await sleepWithAbort(AI_CONFIG.ocrInterBatchDelayMs, options.signal);
            }
          }
        })
      );
    }

    const orderedOcrTexts = batches
      .map((b) => completedOcrBatches[String(b.index)])
      .filter((txt): txt is string => Boolean(txt && txt.trim()));

    if (orderedOcrTexts.length !== batches.length) {
      throw new Error('AI OCR did not complete all PDF page batches. Please retry processing.');
    }

    const meaningfulOcrChars = orderedOcrTexts
      .join('\n')
      .replace(/\[(?:No readable text on )?Page \d+\]/gi, '')
      .trim().length;

    if (meaningfulOcrChars < 20 && totalChars < 20) {
      throw new Error(
        'AI OCR could not extract readable study text from the uploaded PDF pages. Please ensure the scanned pages are legible and try again.'
      );
    }

    const method: 'ocr' | 'hybrid' = totalChars > 100 ? 'hybrid' : 'ocr';
    return {
      pageTexts: orderedOcrTexts,
      pageCount: numPages,
      method,
    };
  }

  return {
    pageTexts: pageTexts.map((t, idx) => `[Page ${idx + 1}]\n${t}`),
    pageCount: numPages,
    method: 'text',
  };
}

async function extractTextFromDocx(buffer: Buffer): Promise<{ text: string; pageCount: number }> {
  const result = await mammoth.extractRawText({ buffer });
  const text = (result.value || '').trim();
  const wordCount = countWords(text);
  return {
    text,
    pageCount: Math.max(1, Math.ceil(wordCount / 380)),
  };
}

function decodeXmlEntities(str: string): string {
  if (!str.includes('&')) return str;
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)));
}

function extractXmlTextRuns(xml: string): string {
  const textRunRegex = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g;
  const parts: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = textRunRegex.exec(xml)) !== null) {
    const cleaned = decodeXmlEntities(match[1]).trim();
    if (cleaned) {
      parts.push(cleaned);
    }
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

async function extractTextFromPptx(buffer: Buffer): Promise<{ slideTexts: string[]; pageCount: number }> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error(
      'Could not read this PPTX file. Please ensure it is a valid PowerPoint (.pptx) presentation and not a corrupted or legacy .ppt file.'
    );
  }

  const slideEntries = Object.keys(zip.files)
    .map((name) => {
      const m = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(name);
      return m ? { name, slideNum: parseInt(m[1], 10) } : null;
    })
    .filter((entry): entry is { name: string; slideNum: number } => entry !== null)
    .sort((a, b) => a.slideNum - b.slideNum);

  const extractedSlides = await runWithConcurrency(slideEntries, 12, async (entry, idx) => {
    const slideFile = zip.files[entry.name];
    const noteFile =
      zip.files[`ppt/notesSlides/notesSlide${entry.slideNum}.xml`] ||
      zip.files[`ppt/notesSlides/notesSlide${idx + 1}.xml`];

    const [xml, noteXml] = await Promise.all([
      slideFile.async('text'),
      noteFile ? noteFile.async('text') : Promise.resolve(''),
    ]);

    const bodyText = extractXmlTextRuns(xml);
    const notesText = noteXml ? extractXmlTextRuns(noteXml) : '';
    const displayNum = idx + 1;
    const combined = notesText ? `${bodyText}\nNotes: ${notesText}`.trim() : bodyText;
    return combined ? `[Slide ${displayNum}]\n${combined}` : '';
  });

  const slideTexts = extractedSlides.filter(Boolean);

  // Fallback for SmartArt / diagram text nodes if slides had sparse direct text
  if (slideTexts.reduce((acc, s) => acc + s.length, 0) < 20) {
    const extraFiles = Object.keys(zip.files).filter((name) =>
      /^ppt\/(diagrams\/data|charts\/chart)\d+\.xml$/i.test(name)
    );
    const extraTexts = await runWithConcurrency(extraFiles, 8, async (extraName) => {
      const xml = await zip.files[extraName].async('text');
      return extractXmlTextRuns(xml);
    });
    for (const text of extraTexts) {
      if (text) slideTexts.push(text);
    }
  }

  return {
    slideTexts,
    pageCount: Math.max(1, slideEntries.length),
  };
}

function extractLegacyBinaryText(buffer: Buffer): { text: string; pageCount: number } {
  // Extract readable ASCII text runs from legacy .doc / .ppt binary containers
  const asciiMatches = buffer
    .toString('latin1')
    .match(/[A-Za-z0-9.,;:'"!?()\[\]{}\-+/*=<>@#$%& \t\r\n]{16,}/g) || [];
  const clean = asciiMatches
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => /[a-zA-Z]{3,}/.test(s) && !/Microsoft|Root Entry|WordDocument|PowerPoint/.test(s))
    .join('\n');

  const wordCount = countWords(clean);
  return {
    text: clean,
    pageCount: Math.max(1, Math.ceil(wordCount / 350)),
  };
}

function buildChunks(fullText: string, pageCount: number): ParsedChunk[] {
  const maxChunkChars = 28000;
  const trimmed = fullText.trim();
  if (!trimmed) {
    return [{ chunkIndex: 0, pageRange: `1-${pageCount}`, content: '' }];
  }

  if (trimmed.length <= maxChunkChars) {
    return [{ chunkIndex: 0, pageRange: `1-${pageCount}`, content: trimmed }];
  }

  const chunks: ParsedChunk[] = [];
  let cursor = 0;
  let index = 0;
  const totalLen = trimmed.length;

  while (cursor < totalLen && index < 50) {
    let end = Math.min(cursor + maxChunkChars, totalLen);
    if (end < totalLen) {
      const lastNewline = trimmed.lastIndexOf('\n', end);
      if (lastNewline > cursor + maxChunkChars * 0.6) {
        end = lastNewline;
      }
    }
    const startPage = Math.max(1, Math.floor((cursor / totalLen) * pageCount) + 1);
    const endPage = Math.min(pageCount, Math.max(startPage, Math.ceil((end / totalLen) * pageCount)));
    chunks.push({
      chunkIndex: index,
      pageRange: `${startPage}-${endPage}`,
      content: trimmed.slice(cursor, end).trim(),
    });
    cursor = end;
    index++;
  }

  return chunks;
}

export async function processUploadedDocument(
  file: DocumentProcessInput,
  userSubjectHint: string,
  onProgress: (p: ExtractionProgress) => void,
  options: ProcessDocumentOptions = {}
): Promise<ExtractedDocumentResult> {
  const fileType = detectExtension(file.originalname);

  if (options.signal?.aborted) {
    throw new ClientCancelledError();
  }

  let rawText = options.checkpoint?.rawText || '';
  let pageCount = options.checkpoint?.pageCount || 1;
  let extractionMethod: 'text' | 'ocr' | 'hybrid' =
    options.checkpoint?.extractionMethod || 'text';

  if (rawText && rawText.trim().length >= 20) {
    onProgress({
      stage: 'chunking',
      message: `Resuming from extracted ${pageCount} pages...`,
      progress: 78,
      totalPages: pageCount,
    });
  } else {
    onProgress({
      stage: 'extracting',
      message: `Reading ${file.originalname}...`,
      progress: 12,
    });

    if (fileType === 'txt') {
      rawText = file.buffer.toString('utf-8').trim();
      const wc = countWords(rawText);
      pageCount = Math.max(1, Math.ceil(wc / 380));
    } else if (fileType === 'docx') {
      const res = await extractTextFromDocx(file.buffer);
      rawText = res.text;
      pageCount = res.pageCount;
    } else if (fileType === 'pptx') {
      const res = await extractTextFromPptx(file.buffer);
      rawText = res.slideTexts.join('\n\n');
      pageCount = res.pageCount;
    } else if (fileType === 'pdf') {
      const res = await extractTextFromPdf(file.buffer, onProgress, options);
      rawText = res.pageTexts.join('\n\n');
      pageCount = res.pageCount;
      extractionMethod = res.method;
    } else {
      // .doc or .ppt legacy binary
      const res = extractLegacyBinaryText(file.buffer);
      rawText = res.text;
      pageCount = res.pageCount;
    }

    if (!rawText || rawText.trim().length < 20) {
      throw new Error(
        `Could not extract readable study content from ${file.originalname}. If this is an image-only slide deck or legacy .doc/.ppt binary file, please convert it to .docx, .pptx with text, or .pdf and re-upload.`
      );
    }

    if (fileType !== 'pdf') {
      onProgress({
        stage: 'extracting',
        message: `Extracted text from ${pageCount} ${fileType === 'pptx' || fileType === 'ppt' ? 'slides' : 'pages'}.`,
        progress: 45,
        totalPages: pageCount,
      });
    }

    options.onCheckpoint?.({
      rawText,
      pageCount,
      extractionMethod,
    });
  }

  if (options.signal?.aborted) {
    throw new ClientCancelledError();
  }

  onProgress({
    stage: 'chunking',
    message: `Organizing ${pageCount} pages into context-aware chunks...`,
    progress: 80,
    totalPages: pageCount,
  });

  const chunks = buildChunks(rawText, pageCount);
  const wordCount = countWords(rawText);

  onProgress({
    stage: 'analyzing',
    message: 'Identifying subject, chapters, formulas, and key examination topics...',
    progress: 88,
    totalPages: pageCount,
  });

  // Sample beginning, middle, and end chunks so topic detection covers the whole document
  const sampleSegments: string[] = [];
  if (chunks.length === 1) {
    sampleSegments.push(chunks[0].content.slice(0, 24000));
  } else {
    sampleSegments.push(chunks[0].content.slice(0, 9000));
    const midIdx = Math.floor(chunks.length / 2);
    sampleSegments.push(chunks[midIdx].content.slice(0, 8000));
    sampleSegments.push(chunks[chunks.length - 1].content.slice(0, 8000));
  }

  const ai = options.aiClient ?? getAiClient();
  const analysisRes = await callWithModelFallback({
    primaryModel: AI_CONFIG.model,
    fallbackModel: AI_CONFIG.fallbackModel,
    invoke: (modelName, attemptSignal, isFallback) =>
      ai.models.generateContent({
        model: modelName,
        contents:
          `Analyze the following academic study material and extract:\n` +
          `1. "subject": The primary academic subject (if user provided hint "${userSubjectHint}", verify or refine it).\n` +
          `2. "title": A clean, concise academic title for this study document.\n` +
          `3. "detectedTopics": Up to 18 key topics, chapters, concepts, theorems, or programming modules covered across the entire material.\n` +
          `4. "summary": A clear 2-3 sentence academic summary describing what concepts, formulas, or code topics are covered.\n\n` +
          `CONTENT EXCERPTS:\n${sampleSegments.join('\n\n---\n\n')}`,
        config: {
          abortSignal: attemptSignal,
          ...(!isFallback && supportsThinkingLevel(modelName)
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              subject: { type: Type.STRING },
              title: { type: Type.STRING },
              detectedTopics: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              summary: { type: Type.STRING },
            },
            required: ['subject', 'title', 'detectedTopics', 'summary'],
          },
        },
      }),
    retryOptions: {
      maxRetries: AI_CONFIG.maxAiRetries,
      timeoutMs: AI_CONFIG.requestTimeoutMs,
      signal: options.signal,
      onRetry: (info) => {
        onProgress({
          stage: 'analyzing',
          message: `AI analysis temporarily busy (${info.reason}). Retrying topic extraction (${info.attempt}/${info.maxRetries} in ${(info.delayMs / 1000).toFixed(1)}s)...`,
          progress: 88,
          totalPages: pageCount,
        });
      },
    },
    onFallback: (fallbackModel) => {
      onProgress({
        stage: 'analyzing',
        message: `Primary AI model busy — completing topic extraction with backup model (${fallbackModel})...`,
        progress: 88,
        totalPages: pageCount,
      });
    },
  });

  const rawJson = (analysisRes.text || '').trim();
  if (!rawJson) {
    throw new Error('AI topic analysis returned an empty response. Your file has been preserved — please retry.');
  }

  let parsedMeta = {
    subject: userSubjectHint || 'General Academics',
    title: file.originalname.replace(/\.[^.]+$/, ''),
    detectedTopics: ['Core Concepts'],
    summary: 'Uploaded academic study material ready for examination paper generation.',
  };

  try {
    const json = JSON.parse(rawJson) as Partial<typeof parsedMeta>;
    parsedMeta = {
      subject: (userSubjectHint && userSubjectHint.trim()) || json.subject || parsedMeta.subject,
      title: (json.title || parsedMeta.title).slice(0, 200),
      detectedTopics:
        Array.isArray(json.detectedTopics) && json.detectedTopics.length > 0
          ? json.detectedTopics.slice(0, 20).map((t) => String(t).slice(0, 120))
          : parsedMeta.detectedTopics,
      summary: (json.summary || parsedMeta.summary).slice(0, 3800),
    };
  } catch {
    // Keep extracted content & fallback title/subject only if text JSON had minor formatting variance
  }

  onProgress({
    stage: 'ready',
    message: 'Document indexed and ready for examination generation.',
    progress: 100,
    totalPages: pageCount,
  });

  // Cap primary document text field at 240,000 chars to stay comfortably under Firestore 1MB limit
  const cappedText = rawText.length > 240000 ? rawText.slice(0, 240000) : rawText;

  return {
    title: parsedMeta.title,
    fileName: file.originalname.slice(0, 240),
    fileType,
    fileSizeBytes: file.size,
    subject: parsedMeta.subject.slice(0, 120),
    detectedTopics: parsedMeta.detectedTopics,
    pageCount,
    wordCount,
    extractionMethod,
    summary: parsedMeta.summary,
    extractedText: cappedText,
    chunks,
  };
}
