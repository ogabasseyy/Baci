import { convertToModelMessages, type UIMessage } from 'ai';
import { type NextRequest, NextResponse } from 'next/server';
import { getMerchantAgentProviderChain } from '@/ai/merchant-agent-provider-chain';
import { createMerchantAgentStreamResponse } from '@/ai/stream-merchant-agent';
import { logger } from '@/lib/logger';
import { resolveMerchantAgentAuthContext } from '@/lib/merchant-agent/auth-context';
import { buildMerchantAgentTools } from '@/lib/merchant-agent/build-tools';
import { buildMerchantAgentSystemPrompt } from '@/lib/merchant-agent/system-prompt';
import { merchantAgentChatRequestSchema } from '@/schemas/merchant-agent-chat';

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

  const parsed = merchantAgentChatRequestSchema.safeParse(body);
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
