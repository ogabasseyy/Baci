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

const textPartSchema = z.object({
  type: z.literal('text'),
  text: z.string(),
  state: z.enum(['streaming', 'done']).optional(),
});

const filePartSchema = z.object({
  type: z.literal('file'),
  mediaType: z.string().min(1),
  url: z.string().min(1),
  filename: z.string().optional(),
});

const reasoningPartSchema = z.object({
  type: z.literal('reasoning'),
  text: z.string(),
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
  toolCallId: z.string().min(1),
  state: z.string().min(1),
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
  id: z.string().min(1).optional(),
  role: z.enum(['system', 'user', 'assistant']),
  parts: z.array(uiMessagePartSchema).min(1),
});

const chatRequestSchema = z.object({
  messages: z.array(uiMessageSchema).min(1).max(32),
  screenContext: agentScreenContextSchema.optional(),
});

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
