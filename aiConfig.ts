import { GoogleGenAI } from '@google/genai';

const DEPRECATED_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
]);

const DEFAULT_MODEL = 'gemini-4-hydrogen';
const DEFAULT_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

function resolveCentralModel(envValue: string | undefined, fallback: string): string {
  const candidate = envValue?.trim();
  if (!candidate) return fallback;
  if (DEPRECATED_MODELS.has(candidate.toLowerCase())) {
    console.warn(
      `[AI Config] Ignoring deprecated Gemini model "${candidate}". Falling back to "${fallback}".`
    );
    return fallback;
  }
  return candidate;
}

function clampInt(raw: string | undefined, min: number, max: number, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export const AI_CONFIG = {
  model: resolveCentralModel(process.env.GEMINI_MODEL, DEFAULT_MODEL),
  ocrModel: resolveCentralModel(
    process.env.GEMINI_OCR_MODEL || process.env.GEMINI_MODEL,
    DEFAULT_MODEL
  ),
  fallbackModel: resolveCentralModel(process.env.GEMINI_FALLBACK_MODEL, DEFAULT_FALLBACK_MODEL),
  requestTimeoutMs: clampInt(process.env.GEMINI_TIMEOUT_MS, 10_000, 180_000, 65_000),
  ocrBatchSize: clampInt(process.env.GEMINI_OCR_BATCH_SIZE, 1, 4, 2),
  ocrMaxPages: clampInt(process.env.GEMINI_OCR_MAX_PAGES, 1, 80, 40),
  ocrInterBatchDelayMs: clampInt(process.env.GEMINI_OCR_BATCH_DELAY_MS, 0, 5_000, 350),
  maxOcrRetries: clampInt(process.env.GEMINI_OCR_MAX_RETRIES, 0, 6, 4),
  maxAiRetries: clampInt(process.env.GEMINI_AI_MAX_RETRIES, 0, 5, 3),
  retryBaseDelayMs: clampInt(process.env.GEMINI_RETRY_BASE_DELAY_MS, 300, 10_000, 1_500),
  retryMaxDelayMs: clampInt(process.env.GEMINI_RETRY_MAX_DELAY_MS, 1_000, 30_000, 16_000),
} as const;

export class AiTimeoutError extends Error {
  readonly code = 'AI_TIMEOUT';
  constructor(timeoutMs: number) {
    super(`AI request timed out after ${Math.round(timeoutMs / 1000)}s`);
    this.name = 'AiTimeoutError';
  }
}

export class ClientCancelledError extends Error {
  readonly code = 'CLIENT_CANCELLED';
  constructor(message = 'Processing cancelled by client.') {
    super(message);
    this.name = 'ClientCancelledError';
  }
}

export function getAiClient(timeoutMs: number = AI_CONFIG.requestTimeoutMs): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface ExtractedErrorSignals {
  status?: number;
  message: string;
  upperText: string;
  code?: string;
}

function extractErrorSignals(err: unknown): ExtractedErrorSignals {
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown AI error');
  let status: number | undefined;
  let code: string | undefined;

  if (err && typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    if (typeof obj.status === 'number') status = obj.status;
    else if (typeof obj.statusCode === 'number') status = obj.statusCode;
    if (typeof obj.code === 'string') code = obj.code;
  }

  // Some @google/genai errors serialize the JSON response inside error.message
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { code?: number; status?: string; message?: string };
        code?: number;
        status?: string;
      };
      const nestedCode = parsed.error?.code ?? parsed.code;
      const nestedStatus = parsed.error?.status ?? parsed.status;
      if (!status && typeof nestedCode === 'number') status = nestedCode;
      if (!code && typeof nestedStatus === 'string') code = nestedStatus;
    } catch {
      // Non-JSON trailing braces; ignore
    }
  }

  const upperText = `${rawMessage} ${code || ''}`.toUpperCase();
  return { status, message: rawMessage, upperText, code };
}

export function isTransientGeminiError(err: unknown): boolean {
  if (err instanceof ClientCancelledError) return false;
  if (err instanceof AiTimeoutError) return true;

  const { status, upperText, code } = extractErrorSignals(err);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  if (
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT'
  ) {
    return true;
  }
  return (
    upperText.includes('503') ||
    upperText.includes('UNAVAILABLE') ||
    upperText.includes('429') ||
    upperText.includes('RESOURCE_EXHAUSTED') ||
    upperText.includes('OVERLOADED') ||
    upperText.includes('HIGH DEMAND') ||
    upperText.includes('TRY AGAIN LATER') ||
    upperText.includes('502') ||
    upperText.includes('504') ||
    upperText.includes('DEADLINE_EXCEEDED') ||
    upperText.includes('ETIMEDOUT') ||
    upperText.includes('ECONNRESET') ||
    upperText.includes('FETCH FAILED')
  );
}

export function supportsThinkingLevel(modelName: string): boolean {
  const normalized = modelName.trim().toLowerCase();
  if (normalized.includes('flash-lite')) return false;
  return normalized.startsWith('gemini-4-') || normalized.startsWith('gemini-3-');
}

export interface FormattedAiError {
  status: number;
  upstreamStatus?: number;
  message: string;
  retryable: boolean;
  code: string;
}

export type AiErrorContext = 'document' | 'ai';

export function formatGeminiError(
  err: unknown,
  context: AiErrorContext = 'ai'
): FormattedAiError {
  const preserveHint =
    context === 'document'
      ? 'Your uploaded file and progress have been preserved — please click Retry without re-uploading.'
      : 'Please wait a few moments and try again.';

  if (err instanceof ClientCancelledError) {
    return {
      status: 499,
      message: err.message,
      retryable: true,
      code: 'CLIENT_CANCELLED',
    };
  }

  if (err instanceof AiTimeoutError) {
    return {
      status: 500,
      upstreamStatus: 504,
      message: `AI processing timed out while waiting for a response. ${preserveHint}`,
      retryable: true,
      code: 'AI_TIMEOUT',
    };
  }

  const { status, message, upperText } = extractErrorSignals(err);

  if (
    status === 503 ||
    upperText.includes('503') ||
    upperText.includes('UNAVAILABLE') ||
    upperText.includes('OVERLOADED') ||
    upperText.includes('HIGH DEMAND')
  ) {
    return {
      status: 500,
      upstreamStatus: 503,
      message: `The AI service is temporarily busy (Error 503 UNAVAILABLE) after automatic retries. ${preserveHint}`,
      retryable: true,
      code: 'AI_UNAVAILABLE',
    };
  }

  if (status === 429 || upperText.includes('RESOURCE_EXHAUSTED') || upperText.includes('429')) {
    return {
      status: 429,
      upstreamStatus: 429,
      message: `AI provider rate limit or quota reached (Error 429) after automatic retries. ${preserveHint}`,
      retryable: true,
      code: 'RATE_LIMITED',
    };
  }

  if (
    status === 504 ||
    upperText.includes('DEADLINE_EXCEEDED') ||
    upperText.includes('ETIMEDOUT') ||
    upperText.includes('TIMED OUT')
  ) {
    return {
      status: 500,
      upstreamStatus: 504,
      message: `The AI service took too long to respond. ${preserveHint}`,
      retryable: true,
      code: 'AI_TIMEOUT',
    };
  }

  if (
    status === 403 ||
    upperText.includes('API_KEY_INVALID') ||
    upperText.includes('PERMISSION_DENIED') ||
    upperText.includes('403')
  ) {
    return {
      status: 401,
      upstreamStatus: 403,
      message: 'Gemini API key authentication failed. Please verify your API key in Settings > Secrets.',
      retryable: false,
      code: 'AUTH_ERROR',
    };
  }

  if (status === 404 || upperText.includes('NOT_FOUND')) {
    return {
      status: 500,
      upstreamStatus: 404,
      message: `Configured AI model "${AI_CONFIG.model}" was not found or is currently unavailable.`,
      retryable: false,
      code: 'MODEL_NOT_FOUND',
    };
  }

  // Strip raw trailing JSON payloads from SDK messages if present so UI errors stay readable
  const cleanMessage = message.replace(/\s*\{[\s\S]*\}\s*$/, '').trim() ||
    'AI processing failed unexpectedly. Please try again.';

  const rawStatus = status && status >= 400 && status < 600 ? status : 500;
  // Never emit 403/502/503/504 directly because reverse proxies intercept them into HTML error pages
  const safeStatus =
    rawStatus === 403
      ? 401
      : rawStatus === 502 || rawStatus === 503 || rawStatus === 504
        ? 500
        : rawStatus;

  return {
    status: safeStatus,
    upstreamStatus: rawStatus !== safeStatus ? rawStatus : undefined,
    message: cleanMessage,
    retryable: rawStatus >= 500,
    code: 'AI_ERROR',
  };
}

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new ClientCancelledError());
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(new ClientCancelledError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface RetryAttemptInfo {
  attempt: number;
  maxRetries: number;
  delayMs: number;
  reason: string;
}

export interface ExecuteRetryOptions {
  maxRetries?: number;
  timeoutMs?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  signal?: AbortSignal;
  onRetry?: (info: RetryAttemptInfo) => void;
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    throw new ClientCancelledError();
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new ClientCancelledError());
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new AiTimeoutError(timeoutMs));
    }, timeoutMs);

    signal?.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      }
    );
  });
}

export async function executeWithRetryAndTimeout<T>(
  operation: (attemptSignal: AbortSignal) => Promise<T>,
  options: ExecuteRetryOptions = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? AI_CONFIG.maxAiRetries;
  const timeoutMs = options.timeoutMs ?? AI_CONFIG.requestTimeoutMs;
  const baseDelayMs = options.baseDelayMs ?? AI_CONFIG.retryBaseDelayMs;
  const maxDelayMs = options.maxDelayMs ?? AI_CONFIG.retryMaxDelayMs;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options.signal?.aborted) {
      throw new ClientCancelledError();
    }

    const attemptController = new AbortController();
    const forwardAbort = () => attemptController.abort();
    options.signal?.addEventListener('abort', forwardAbort, { once: true });
    const timeoutHandle = setTimeout(() => attemptController.abort(), timeoutMs);

    try {
      const result = await withTimeout(
        operation(attemptController.signal),
        timeoutMs,
        options.signal
      );
      clearTimeout(timeoutHandle);
      options.signal?.removeEventListener('abort', forwardAbort);
      return result;
    } catch (err) {
      clearTimeout(timeoutHandle);
      options.signal?.removeEventListener('abort', forwardAbort);
      lastError = err;

      if (options.signal?.aborted || err instanceof ClientCancelledError) {
        throw new ClientCancelledError();
      }

      if (!isTransientGeminiError(err) || attempt >= maxRetries) {
        break;
      }

      const jitter = 0.75 + Math.random() * 0.5;
      const delayMs = Math.min(
        maxDelayMs,
        Math.round(baseDelayMs * Math.pow(2, attempt) * jitter)
      );
      const { status, upperText } = extractErrorSignals(err);
      const reason =
        err instanceof AiTimeoutError
          ? 'request timeout'
          : status === 429 || upperText.includes('429') || upperText.includes('RESOURCE_EXHAUSTED')
            ? 'rate limit (429)'
            : 'service unavailable (503)';

      options.onRetry?.({
        attempt: attempt + 1,
        maxRetries,
        delayMs,
        reason,
      });

      await sleepWithAbort(delayMs, options.signal);
    }
  }

  throw lastError;
}

export async function callWithModelFallback<T>(params: {
  primaryModel: string;
  fallbackModel?: string;
  invoke: (model: string, attemptSignal: AbortSignal, isFallback: boolean) => Promise<T>;
  retryOptions?: ExecuteRetryOptions;
  onFallback?: (fallbackModel: string) => void;
}): Promise<T> {
  try {
    return await executeWithRetryAndTimeout(
      (attemptSignal) => params.invoke(params.primaryModel, attemptSignal, false),
      params.retryOptions
    );
  } catch (err) {
    const fallback = params.fallbackModel?.trim();
    if (
      !fallback ||
      fallback === params.primaryModel ||
      err instanceof ClientCancelledError ||
      !isTransientGeminiError(err)
    ) {
      throw err;
    }

    params.onFallback?.(fallback);
    return executeWithRetryAndTimeout(
      (attemptSignal) => params.invoke(fallback, attemptSignal, true),
      {
        ...params.retryOptions,
        maxRetries: 1,
      }
    );
  }
}

