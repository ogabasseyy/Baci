/**
 * Juicyway API Client — low-level HTTP wrapper
 */

import { logger } from '../logger';
import type { JuicywayApiResponse, JuicywayResult } from './types';

// =============================================================================
// Configuration
// =============================================================================

export const JUICYWAY_BASE_URL = (
  (process.env.JUICYWAY_BASE_URL || '').trim() || 'https://api.spendjuice.com'
).replace(/\/+$/, '');
export const JUICYWAY_SECRET_KEY = (
  process.env.JUICYWAY_SECRET_KEY || ''
).trim();

// =============================================================================
// API Client
// =============================================================================

async function parseJuicywayResponseBody(response: Response): Promise<{
  data: Record<string, unknown> | null;
  rawText: string;
}> {
  if (typeof response.text === 'function') {
    let rawText = '';
    try {
      rawText = await response.text();
    } catch {
      return { data: null, rawText: '' };
    }
    if (!rawText) {
      return { data: null, rawText: '' };
    }
    try {
      const parsed: unknown = JSON.parse(rawText);
      return {
        data:
          parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : null,
        rawText,
      };
    } catch {
      return { data: null, rawText };
    }
  }

  try {
    const parsed: unknown = await response.json();
    return {
      data:
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null,
      rawText: '',
    };
  } catch {
    return { data: null, rawText: '' };
  }
}

function extractFirstString(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string' && item.trim()) {
        return item.trim();
      }
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const msg = (item as Record<string, unknown>).message;
        if (typeof msg === 'string' && msg.trim()) {
          return msg.trim();
        }
      }
    }
  }
  return null;
}

function extractJuicywayErrorMessage(
  data: Record<string, unknown> | null,
  rawText: string,
  status: number
): string {
  if (data) {
    const topMessage = extractFirstString(data.message);
    if (topMessage) {
      return topMessage;
    }
    const directError = extractFirstString(data.error);
    if (directError) {
      return directError;
    }
    if (
      data.error &&
      typeof data.error === 'object' &&
      !Array.isArray(data.error)
    ) {
      const nestedMessage = extractFirstString(
        (data.error as Record<string, unknown>).message
      );
      if (nestedMessage) {
        return nestedMessage;
      }
    }
    const errorsMessage = extractFirstString(data.errors);
    if (errorsMessage) {
      return errorsMessage;
    }
    return `API request failed: ${status}`;
  }

  return rawText.trim() || `API request failed: ${status}`;
}

export async function juicywayRequest<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<JuicywayResult<JuicywayApiResponse<T>>> {
  const url = `${JUICYWAY_BASE_URL}${endpoint}`;

  if (!JUICYWAY_SECRET_KEY) {
    return {
      success: false,
      error: 'JUICYWAY_SECRET_KEY is not configured',
      code: 'CONFIG_ERROR',
    };
  }

  try {
    const response = await fetch(url, {
      ...options,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: JUICYWAY_SECRET_KEY,
        ...options.headers,
      },
    });

    const { data, rawText } = await parseJuicywayResponseBody(response);

    logger.info({
      message: 'Juicyway API Response',
      endpoint,
      status: response.status,
      responseKeys: data ? Object.keys(data) : [],
    });

    if (!response.ok) {
      const apiMessage = extractJuicywayErrorMessage(
        data,
        rawText,
        response.status
      );

      logger.error({
        message: 'Juicyway API Error',
        status: response.status,
        error: apiMessage,
        errors: data?.errors || data || rawText.trim(),
      });
      return {
        success: false,
        error: apiMessage,
        code: `HTTP_${response.status}`,
      };
    }

    if (!data) {
      logger.error({
        message: 'Juicyway API Error',
        status: response.status,
        error: 'Invalid JSON response from Juicyway',
      });
      return {
        success: false,
        error: 'Invalid JSON response from Juicyway',
        code: 'INVALID_RESPONSE',
      };
    }

    return { success: true, data: data as unknown as JuicywayApiResponse<T> };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Network error';
    logger.error({ message: 'Juicyway request failed', error: message });
    return { success: false, error: message, code: 'NETWORK_ERROR' };
  }
}
