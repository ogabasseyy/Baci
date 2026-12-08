import {
  type DeviceGradingAiResult,
  deviceGradingAiResultSchema,
} from '@/schemas/device-grading';
import {
  DEVICE_GRADING_TOTAL_BUDGET_MS,
  gradeDeviceWithGemini,
} from './grade-device-ai';
import {
  DEVICE_GRADING_OPENAI_ATTEMPT_TIMEOUT_MS,
  gradeDeviceWithOpenAI,
} from './grade-device-openai';
import type { DeviceMediaPart } from './read-device-media';

export type DeviceGradingOutcome =
  | { ok: true; data: DeviceGradingAiResult }
  | { ok: false; kind: 'unreadable' | 'failed'; error?: unknown };

/** Malformed model output is `undefined`, which the schema then rejects. */
function parseAndValidateGrading(text: string): DeviceGradingAiResult | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = deviceGradingAiResultSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function hasGeminiCredentials(): boolean {
  return Boolean(
    process.env.GOOGLE_GENAI_API_KEY?.trim() ||
      process.env.GEMINI_API_KEY?.trim()
  );
}

/**
 * Grades device media preferring OpenAI `gpt-6-luna` (primary + backup key
 * failover) for still frames, with bounded fallback to the Gemini chain.
 */
export async function gradeDeviceMedia(
  mediaParts: DeviceMediaPart[],
  options: { signal?: AbortSignal } = {}
): Promise<DeviceGradingOutcome> {
  const deadlineMs = Date.now() + DEVICE_GRADING_TOTAL_BUDGET_MS;
  const canFallbackToGemini = hasGeminiCredentials();

  try {
    const openAiText = await gradeDeviceWithOpenAI(mediaParts, {
      signal: options.signal,
      attemptTimeoutMs: Math.min(
        DEVICE_GRADING_OPENAI_ATTEMPT_TIMEOUT_MS,
        DEVICE_GRADING_TOTAL_BUDGET_MS
      ),
    });
    if (openAiText !== null) {
      const parsed = parseAndValidateGrading(openAiText);
      if (parsed) {
        return { ok: true, data: parsed };
      }
      if (
        !canFallbackToGemini ||
        options.signal?.aborted ||
        Date.now() >= deadlineMs
      ) {
        return { ok: false, kind: 'unreadable' };
      }
      console.warn(
        '[grade-device] OpenAI output unreadable, falling back to Gemini'
      );
    }
  } catch (error) {
    if (
      options.signal?.aborted ||
      !canFallbackToGemini ||
      Date.now() >= deadlineMs
    ) {
      return { ok: false, kind: 'failed', error };
    }
    console.warn(
      '[grade-device] OpenAI grading failed, falling back to Gemini:',
      error instanceof Error ? error.message : 'unknown error'
    );
  }

  const remainingMs = deadlineMs - Date.now();
  if (options.signal?.aborted || remainingMs <= 0) {
    return {
      ok: false,
      kind: 'failed',
      error: new DOMException(
        `Device grading total budget exceeded (${DEVICE_GRADING_TOTAL_BUDGET_MS}ms)`,
        'TimeoutError'
      ),
    };
  }

  try {
    const geminiText = await gradeDeviceWithGemini(mediaParts, {
      signal: options.signal,
      totalBudgetMs: remainingMs,
    });
    const parsed = parseAndValidateGrading(geminiText);
    return parsed
      ? { ok: true, data: parsed }
      : { ok: false, kind: 'unreadable' };
  } catch (error) {
    return { ok: false, kind: 'failed', error };
  }
}
