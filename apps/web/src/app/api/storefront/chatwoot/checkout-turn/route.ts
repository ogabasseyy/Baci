import { type NextRequest, NextResponse } from 'next/server';
import { readCartJsonBody } from '@/lib/cart/request-context';
import { checkCartQuota } from '@/lib/cart/request-quota';
import { loadChatwootCartContext } from '@/lib/chatwoot/cart-context';
import { getChatAutoReplyBinding } from '@/lib/chatwoot/chat-auto-reply-config';
import { verifyChatwootSessionCapability } from '@/lib/chatwoot/commerce-context';
import { checkCsrfProtection } from '@/lib/csrf';
import { orchestrateEkaetteTurn } from '@/lib/ekaette-shopping/orchestrate-ekaette-turn';
import { chatwootCheckoutTurnRequestSchema } from '@/schemas/chatwoot-checkout-turn';

const HEADERS = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
};

const SENSITIVE_PATTERN =
  /(?:(?<!\d)\d(?:[\s-]?\d){9,}(?!\d)|(?<!\d)(?:0|\+?234)[\s-]?[789](?:[\s-]?\d){9}(?!\d)|[^\s@]+@[^\s@]+\.[^\s@]+)/;

function fail(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: HEADERS });
}

/**
 * Context-aware AI turn interpreter for non-sensitive Ekaette checkout steps.
 * Rejects raw sensitive values (10-digit account numbers, emails, phones)
 * before they can ever reach the model.
 */
export async function POST(request: NextRequest) {
  if (process.env.EKAETTE_CHATWOOT_CHECKOUT_ENABLED !== 'true') {
    return fail(404, 'Checkout assistant unavailable');
  }
  const csrf = await checkCsrfProtection(request);
  if (!csrf.valid) return csrf.response ?? fail(403, 'Invalid request');

  const rawBody = await readCartJsonBody(request);
  const parsed = chatwootCheckoutTurnRequestSchema.safeParse(
    rawBody.ok ? rawBody.body : null
  );
  if (!parsed.success) return fail(400, 'Invalid checkout turn request');

  if (
    [
      parsed.data.answer,
      parsed.data.question,
      ...(parsed.data.options ?? []).flatMap((item) => [item.code, item.name]),
    ].some((text) => SENSITIVE_PATTERN.test(text))
  ) {
    return fail(400, 'Sensitive input must not be sent to the AI assistant');
  }

  const cartContext = await loadChatwootCartContext(request);
  if (!cartContext.ok)
    return fail(cartContext.status, 'Chat session unavailable');

  try {
    const capability = await verifyChatwootSessionCapability({
      binding: cartContext.binding,
      state: cartContext.state,
      sessionToken: parsed.data.sessionToken,
    });
    if (capability.conversationId !== parsed.data.conversationId) {
      return fail(403, 'Chat session mismatch');
    }
  } catch {
    return fail(403, 'Chat session unavailable');
  }

  const quota = await checkCartQuota({
    merchantId: cartContext.state.merchantId,
    operation: 'commands',
    subject: cartContext.principal.principalId,
  });
  if (!quota.allowed) return fail(429, 'Too many requests');

  try {
    const { step, question, answer, options, conversationId } = parsed.data;
    const decision = await orchestrateEkaetteTurn({
      kind: 'checkout',
      step,
      question,
      answer,
      options,
      signal: request.signal,
    });
    if (decision.intent === 'handoff') {
      const binding = getChatAutoReplyBinding(cartContext.state.merchantId);
      const moved =
        binding &&
        !request.signal.aborted &&
        (await (
          await import('@/lib/chatwoot/checkout-handoff')
        ).handOverCheckout(
          binding,
          cartContext,
          conversationId,
          parsed.data.requestId
        ));
      return NextResponse.json(
        {
          intent: 'side_question',
          reply:
            moved === 'handed_over'
              ? 'Checkout is paused. I’ve passed your request to the team.'
              : 'Checkout is paused. You can contact the team at https://ogabassey.com/contact.',
        },
        { headers: HEADERS }
      );
    }
    return NextResponse.json(decision, { headers: HEADERS });
  } catch (error) {
    console.warn('[ekaette-checkout-turn] model unavailable', {
      errorType: error instanceof Error ? error.name : 'unknown',
    });
    return fail(503, 'Assistant temporarily unavailable');
  }
}
