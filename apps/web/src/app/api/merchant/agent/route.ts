import { agentScreenContextSchema } from '@baci/shared/contracts';
import { convertToModelMessages, type UIMessage } from 'ai';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getMerchantAgentProviderChain } from '@/ai/merchant-agent-provider-chain';
import { createMerchantAgentStreamResponse } from '@/ai/stream-merchant-agent';
import { logger } from '@/lib/logger';
import { resolveMerchantAgentAuthContext } from '@/lib/merchant-agent/auth-context';
import { buildMerchantAgentTools } from '@/lib/merchant-agent/build-tools';
import { buildMerchantAgentSystemPrompt } from '@/lib/merchant-agent/system-prompt';

const MAX_PARTS_PER_MESSAGE = 16;
const MAX_TEXT_PART_CHARS = 8_000;
const MAX_REASONING_PART_CHARS = 8_000;
const MAX_TOTAL_TEXT_CHARS = 32_000;
const MAX_FILE_PARTS_TOTAL = 1;
const MAX_FILE_URL_CHARS = 2_200_000;

const ALLOWED_IMAGE_MEDIA_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const textPartSchema = z.object({
  type: z.literal('text'),
  text: z.string().max(MAX_TEXT_PART_CHARS),
  state: z.enum(['streaming', 'done']).optional(),
});

const filePartSchema = z.object({
  type: z.literal('file'),
  mediaType: z
    .string()
    .trim()
    .toLowerCase()
    .refine((value) => ALLOWED_IMAGE_MEDIA_TYPES.has(value), {
      message: 'Unsupported attachment mediaType',
    }),
  url: z
    .string()
    .min(1)
    .max(MAX_FILE_URL_CHARS)
    .refine(
      (value) =>
        value.startsWith('data:image/') || value.startsWith('https://'),
      { message: 'Unsupported attachment URL scheme' }
    ),
  filename: z.string().max(160).optional(),
});

const reasoningPartSchema = z.object({
  type: z.literal('reasoning'),
  text: z.string().max(MAX_REASONING_PART_CHARS),
  state: z.enum(['streaming', 'done']).optional(),
});

const stepStartPartSchema = z.object({
  type: z.literal('step-start'),
});

const toolPartSchema = z.looseObject({
  type: z
    .string()
    .refine((t) => t === 'dynamic-tool' || t.startsWith('tool-'), {
      message: 'Unsupported message part type',
    }),
  toolCallId: z.string().min(1).max(128),
  state: z.string().min(1).max(64),
});

const dataSpecPartSchema = z.looseObject({
  type: z.literal('data-spec'),
});

const uiMessagePartSchema = z.union([
  textPartSchema,
  filePartSchema,
  reasoningPartSchema,
  stepStartPartSchema,
  toolPartSchema,
  dataSpecPartSchema,
]);

const uiMessageSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  role: z.enum(['system', 'user', 'assistant']),
  parts: z.array(uiMessagePartSchema).min(1).max(MAX_PARTS_PER_MESSAGE),
});

const chatRequestSchema = z
  .object({
    messages: z.array(uiMessageSchema).min(1).max(32),
    screenContext: agentScreenContextSchema.optional(),
  })
  .superRefine((data, ctx) => {
    let totalTextChars = 0;
    let totalFileParts = 0;
    for (const message of data.messages) {
      for (const part of message.parts) {
        if (
          (part.type === 'text' || part.type === 'reasoning') &&
          typeof part.text === 'string'
        ) {
          totalTextChars += part.text.length;
        } else if (part.type === 'file') {
          totalFileParts += 1;
        }
      }
    }
    if (totalTextChars > MAX_TOTAL_TEXT_CHARS) {
      ctx.addIssue({
        code: 'custom',
        path: ['messages'],
        message: 'Total message text exceeds maximum allowed length',
      });
    }
    if (totalFileParts > MAX_FILE_PARTS_TOTAL) {
      ctx.addIssue({
        code: 'custom',
        path: ['messages'],
        message: 'At most one image attachment may be included per request',
      });
    }
  });

export async function GET(request: NextRequest) {
  const resolved = await resolveMerchantAgentAuthContext(request, {
    skipRateLimit: true,
  });
  if (!resolved.ok) {
    return resolved.response;
  }

  return NextResponse.json(
    {
      enabled: true,
      merchantId: resolved.context.merchantId,
    },
    {
      headers: {
        'Cache-Control': 'private, no-store',
      },
    }
  );
}

export async function POST(request: NextRequest) {
  const resolved = await resolveMerchantAgentAuthContext(request);
  if (!resolved.ok) {
    return resolved.response;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body', code: 'INVALID_JSON' },
      { status: 400 }
    );
  }

  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid chat payload', code: 'VALIDATION_FAILED' },
      { status: 400 }
    );
  }

  const providers = getMerchantAgentProviderChain();
  if (providers.length === 0) {
    return NextResponse.json(
      {
        error: 'OpenAI is not configured (missing OPENAI_API_KEY)',
        code: 'AI_UNAVAILABLE',
      },
      { status: 503 }
    );
  }

  let modelMessages: Awaited<ReturnType<typeof convertToModelMessages>>;
  try {
    // Strip client-rendered `data-spec` UI patches before converting to model messages.
    const sanitizedForModel = parsed.data.messages
      .map((msg) => ({
        ...msg,
        parts: msg.parts.filter((part) => part.type !== 'data-spec'),
      }))
      .filter((msg) => msg.parts.length > 0);

    modelMessages = await convertToModelMessages(
      sanitizedForModel as UIMessage[],
      { ignoreIncompleteToolCalls: true }
    );
  } catch (error) {
    logger.warn({
      message: 'Merchant agent failed to convert UI messages',
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      { error: 'Malformed message history', code: 'INVALID_MESSAGES' },
      { status: 400 }
    );
  }

  let sideEffectStarted = false;
  const tools = buildMerchantAgentTools(
    resolved.context,
    parsed.data.screenContext,
    {
      onSideEffectStarted: () => {
        sideEffectStarted = true;
      },
    }
  );
  const system = buildMerchantAgentSystemPrompt(
    resolved.context,
    parsed.data.screenContext
  );

  const isMobileClient =
    parsed.data.screenContext?.surface === 'mobile-admin' ||
    request.headers.get('authorization')?.startsWith('Bearer ') === true;

  // Per AI SDK v6 Expo streaming docs, mobile clients require `Content-Encoding: none`
  // and `application/octet-stream` so iOS/Android `expo/fetch` streams incrementally
  // without gzip or SSE proxy buffering.
  const streamHeaders: HeadersInit = {
    'Content-Encoding': 'none',
    'Cache-Control': 'no-cache, no-transform',
    ...(isMobileClient ? { 'Content-Type': 'application/octet-stream' } : {}),
  };

  return createMerchantAgentStreamResponse(
    {
      providers,
      system,
      messages: modelMessages,
      tools,
      abortSignal: request.signal,
      sideEffectStarted: () => sideEffectStarted,
      onProviderSelected: (providerName) => {
        logger.info({
          message: 'Merchant agent provider selected',
          providerName,
          merchantId: resolved.context.merchantId,
        });
      },
      onProviderFailed: (providerName, error) => {
        logger.warn({
          message: 'Merchant agent provider attempt failed',
          providerName,
          merchantId: resolved.context.merchantId,
          error: error instanceof Error ? error.message : String(error),
        });
      },
    },
    streamHeaders
  );
}
