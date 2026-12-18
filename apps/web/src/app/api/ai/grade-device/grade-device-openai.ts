import { generateText } from 'ai';
import {
  buildOgabasseyOpenAIProviderOptions,
  createOgabasseyOpenAIProvider,
  OGABASSEY_OPENAI_MODEL_ID,
} from '@/app/api/chat/ogabassey-model-providers';
import {
  DEVICE_GRADING_PROMPT,
  stripMarkdownJsonFences,
} from './grade-device-prompt';
import type { DeviceMediaPart } from './read-device-media';

export const DEVICE_GRADING_OPENAI_ATTEMPT_TIMEOUT_MS = 20_000;

export interface GradeDeviceOpenAIOptions {
  signal?: AbortSignal;
  attemptTimeoutMs?: number;
}

function createAbortError(): DOMException {
  return new DOMException('Device grading request aborted', 'AbortError');
}

function isImageMedia(mediaParts: DeviceMediaPart[]): boolean {
  return (
    mediaParts.length > 0 &&
    mediaParts.every((part) => part.mimeType.startsWith('image/'))
  );
}

/**
 * Grades still device frames with OpenAI `gpt-6-luna` using `OPENAI_API_KEY`
 * and automatic `OPENAI_API_KEY_BACKUP` failover. Returns `null` when OpenAI
 * credentials are absent or the upload is raw video (handled by Gemini).
 */
export async function gradeDeviceWithOpenAI(
  mediaParts: DeviceMediaPart[],
  options: GradeDeviceOpenAIOptions = {}
): Promise<string | null> {
  if (!isImageMedia(mediaParts)) return null;

  const provider = createOgabasseyOpenAIProvider();
  if (!provider) return null;

  if (options.signal?.aborted) {
    throw createAbortError();
  }

  const attemptTimeoutMs = Math.max(
    1,
    options.attemptTimeoutMs ?? DEVICE_GRADING_OPENAI_ATTEMPT_TIMEOUT_MS
  );
  const controller = new AbortController();
  const onCallerAbort = () => controller.abort(createAbortError());
  options.signal?.addEventListener('abort', onCallerAbort, { once: true });

  const timer = setTimeout(() => {
    controller.abort(
      new DOMException(
        `OpenAI request timed out after ${attemptTimeoutMs}ms`,
        'TimeoutError'
      )
    );
  }, attemptTimeoutMs);

  try {
    const result = await generateText({
      model: provider.responses(OGABASSEY_OPENAI_MODEL_ID),
      providerOptions: {
        openai: buildOgabasseyOpenAIProviderOptions(),
      },
      maxRetries: 0,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: DEVICE_GRADING_PROMPT },
            ...mediaParts.map((part) => ({
              type: 'image' as const,
              image: Buffer.from(part.data, 'base64'),
              mediaType: part.mimeType,
            })),
          ],
        },
      ],
      abortSignal: controller.signal,
    });

    return stripMarkdownJsonFences(result.text);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onCallerAbort);
  }
}
