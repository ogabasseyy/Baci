import { ZodError } from 'zod';
import {
  type FetchImplementation,
  ZohoCampaignsError,
} from '@/lib/zoho-campaigns-types';

export const DEFAULT_ZOHO_REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_ZOHO_MAX_RETRIES = 1;
const DEFAULT_ZOHO_RETRY_DELAY_MS = 250;
const MAX_CAUSE_DEPTH = 5;

const GENERIC_ERROR_NAMES = new Set([
  'Error',
  'TypeError',
  'ZohoCampaignsError',
]);

function getErrorCode(value: object): string | undefined {
  if (!('code' in value)) return undefined;
  const code = (value as { code?: unknown }).code;
  return typeof code === 'string' && code.trim() ? code.trim() : undefined;
}

function getErrorMessage(value: object): string | undefined {
  if (!('message' in value)) return undefined;
  const message = (value as { message?: unknown }).message;
  return typeof message === 'string' && message.trim()
    ? message.trim()
    : undefined;
}

function getErrorName(value: object): string | undefined {
  if (!('name' in value)) return undefined;
  const name = (value as { name?: unknown }).name;
  return typeof name === 'string' && name.trim() ? name.trim() : undefined;
}

function formatErrorLayer(
  value: unknown,
  seen: Set<unknown>,
  depth: number
): string | null {
  if (depth > MAX_CAUSE_DEPTH || value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'object') {
    const text = String(value).trim();
    return text || null;
  }
  if (seen.has(value)) return null;
  seen.add(value);

  const name = getErrorName(value);
  const code = getErrorCode(value);
  const message = getErrorMessage(value);
  const meaningfulName =
    name && !GENERIC_ERROR_NAMES.has(name) ? name : undefined;

  const headParts: string[] = [];
  if (meaningfulName && !message?.startsWith(meaningfulName)) {
    headParts.push(meaningfulName);
  }
  if (code && !message?.includes(code)) {
    headParts.push(`[${code}]`);
  }

  const prefix = headParts.join(' ');
  const headline =
    prefix && message ? `${prefix}: ${message}` : message || prefix || null;

  const segments: string[] = [];
  if (headline) segments.push(headline);

  if ('cause' in value) {
    const causeSegment = formatErrorLayer(
      (value as { cause?: unknown }).cause,
      seen,
      depth + 1
    );
    if (causeSegment) segments.push(causeSegment);
  }

  if (
    'errors' in value &&
    Array.isArray((value as { errors?: unknown }).errors)
  ) {
    const nested = (value as { errors: unknown[] }).errors[0];
    const nestedSegment = formatErrorLayer(nested, seen, depth + 1);
    if (nestedSegment) segments.push(nestedSegment);
  }

  return segments.length > 0 ? segments.join(': ') : null;
}

/**
 * Unwraps nested `error.cause` (such as undici `TypeError: fetch failed` socket
 * causes and `TimeoutError` / error codes) into a single diagnostic string.
 */
export function formatZohoErrorMessage(
  error: unknown,
  fallback = 'Unknown Zoho error'
): string {
  if (error instanceof ZohoCampaignsError) {
    if (error.cause === undefined) {
      return error.message;
    }
    const causeSegment = formatErrorLayer(error.cause, new Set([error]), 1);
    return causeSegment ? `${error.message}: ${causeSegment}` : error.message;
  }

  if (error instanceof Error || error instanceof DOMException) {
    return formatErrorLayer(error, new Set(), 0) ?? fallback;
  }

  return typeof error === 'string' && error.trim() ? error.trim() : fallback;
}

const ZOHO_BODY_READ_METHODS = new Set([
  'arrayBuffer',
  'blob',
  'bytes',
  'json',
  'text',
]);

export function withZohoRequestTimeout(
  fetchImpl: FetchImplementation,
  timeoutMs: number
): FetchImplementation {
  return async (input, init) => {
    const controller = new AbortController();
    const upstreamSignal = init?.signal;
    let timedOut = false;
    let cleanedUp = false;

    const createAbortReasonError = () =>
      timedOut
        ? new ZohoCampaignsError(
            `Zoho Campaigns request timed out after ${timeoutMs}ms`,
            { code: 'TIMEOUT' }
          )
        : controller.signal.reason instanceof Error
          ? controller.signal.reason
          : new DOMException('Zoho Campaigns request aborted', 'AbortError');

    const abortFromUpstream = () => controller.abort(upstreamSignal?.reason);
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      clearTimeout(timeout);
      upstreamSignal?.removeEventListener('abort', abortFromUpstream);
    };

    if (upstreamSignal?.aborted) {
      controller.abort(upstreamSignal.reason);
    } else {
      upstreamSignal?.addEventListener('abort', abortFromUpstream, {
        once: true,
      });
    }

    let response: Response;
    try {
      response = await fetchImpl(input, { ...init, signal: controller.signal });
    } catch (error) {
      cleanup();
      if (timedOut) {
        throw createAbortReasonError();
      }
      throw error;
    }

    return new Proxy(response, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (
          typeof prop !== 'string' ||
          !ZOHO_BODY_READ_METHODS.has(prop) ||
          typeof value !== 'function'
        ) {
          return typeof value === 'function' ? value.bind(target) : value;
        }

        return async (...args: unknown[]) => {
          if (controller.signal.aborted) {
            cleanup();
            throw createAbortReasonError();
          }

          let onAbort: (() => void) | undefined;
          const abortPromise = new Promise<never>((_resolve, reject) => {
            onAbort = () => reject(createAbortReasonError());
            controller.signal.addEventListener('abort', onAbort, {
              once: true,
            });
          });

          try {
            const readPromise = Promise.resolve(
              (value as (...a: unknown[]) => Promise<unknown>).apply(
                target,
                args
              )
            );
            readPromise.catch(() => undefined);
            return await Promise.race([readPromise, abortPromise]);
          } catch (error) {
            if (timedOut) {
              void target.body?.cancel?.().catch(() => undefined);
              throw createAbortReasonError();
            }
            throw error;
          } finally {
            if (onAbort) {
              controller.signal.removeEventListener('abort', onAbort);
            }
            cleanup();
          }
        };
      },
    });
  };
}

export function isRetryableZohoError(error: unknown): boolean {
  if (error instanceof ZodError) {
    return false;
  }
  if (error instanceof ZohoCampaignsError) {
    if (error.code === 'TIMEOUT') {
      return true;
    }
    if (error.statusCode !== undefined) {
      return (
        error.statusCode >= 500 ||
        error.statusCode === 429 ||
        error.statusCode === 408
      );
    }
    return false;
  }
  if (error instanceof DOMException) {
    return error.name === 'TimeoutError';
  }
  if (error instanceof Error) {
    return error.name !== 'AbortError';
  }
  return false;
}

function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function retryZohoOperation<T>(
  operation: () => Promise<T>,
  options: { maxRetries?: number; retryDelayMs?: number } = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? DEFAULT_ZOHO_MAX_RETRIES;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_ZOHO_RETRY_DELAY_MS;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= maxRetries || !isRetryableZohoError(error)) {
        throw error;
      }
      await delay(retryDelayMs * (attempt + 1));
    }
  }
  throw lastError;
}
