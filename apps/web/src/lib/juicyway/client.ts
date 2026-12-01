/**
 * Juicyway API Client — low-level HTTP wrapper
 */

import { logger } from '../logger';
import type { JuicywayApiResponse, JuicywayResult } from './types';

// =============================================================================
// Configuration
// =============================================================================

export const JUICYWAY_BASE_URL = (
  process.env.JUICYWAY_BASE_URL || 'https://api.spendjuice.com'
).trim();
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
    const rawText = await response.text();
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

  const parsed: unknown = await response.json();
  return {
    data:
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null,
    rawText: '',
  };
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
      const apiMessage =
        (typeof data?.message === 'string' && data.message.trim()) ||
        rawText.trim() ||
        `API request failed: ${response.status}`;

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
