import { createHmac, timingSafeEqual } from 'node:crypto';
import { type NextRequest, NextResponse } from 'next/server';
import { fetchGoogleAutocomplete } from '@/app/api/places/google-autocomplete';
import { readCartJsonBody } from '@/lib/cart/request-context';
import { checkCartQuota } from '@/lib/cart/request-quota';
import { loadChatwootCartContext } from '@/lib/chatwoot/cart-context';
import {
  challengePrivateKeyPem,
  verifyChatwootSessionCapability,
} from '@/lib/chatwoot/commerce-context';
import { checkCsrfProtection } from '@/lib/csrf';
import { orchestrateEkaetteTurn } from '@/lib/ekaette-shopping/orchestrate-ekaette-turn';
import {
  type ChatwootDeliveryMatch,
  chatwootDeliveryConfirmationInputSchema as inputSchema,
} from '@/schemas/chatwoot-delivery-confirmation';

function response(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
const result = (decision: string, status = 200) =>
  response({ decision }, status);

function signMatch(scope: string, match: Omit<ChatwootDeliveryMatch, 'proof'>) {
  return createHmac('sha256', challengePrivateKeyPem(process.env))
    .update(
      JSON.stringify([
        'ekaette-delivery-match-v1',
        scope,
        match.placeId,
        match.label,
        match.googleSession,
        match.expiresAt,
      ])
    )
    .digest('hex');
}

export async function POST(request: NextRequest) {
  if (process.env.EKAETTE_CHATWOOT_CHECKOUT_ENABLED !== 'true') {
    return result('unclear', 404);
  }
  if (!(await checkCsrfProtection(request)).valid)
    return result('unclear', 403);
  const body = await readCartJsonBody(request);
  const parsed = inputSchema.safeParse(body.ok ? body.body : null);
  if (!parsed.success) return result('unclear', 400);

  try {
    const context = await loadChatwootCartContext(request);
    if (!context.ok) return result('unclear', context.status);
    const { conversationId, sessionToken } = parsed.data;
    const capability = await verifyChatwootSessionCapability({
      binding: context.binding,
      state: context.state,
      sessionToken,
    });
    if (capability.conversationId !== conversationId)
      return result('unclear', 403);
    const quota = await checkCartQuota({
      merchantId: context.state.merchantId,
      operation: 'commands',
      subject: context.principal.principalId,
    });
    if (!quota.allowed) return result('unclear', 429);
    const scope = JSON.stringify([
      context.state,
      conversationId,
      capability.visitorTokenSha256,
    ]);
    if (parsed.data.action === 'search') {
      const object = await orchestrateEkaetteTurn({
        kind: 'address',
        address: parsed.data.address,
        signal: request.signal,
      });
      if (object.decision !== 'address') return result(object.decision);
      const googleSession = crypto.randomUUID();
      const google = await fetchGoogleAutocomplete(
        parsed.data.address,
        googleSession,
        'NG'
      );
      if (google.status !== 200)
        return response({ error: 'Address lookup unavailable' }, 503);
      const prediction = google.body.predictions?.[0];
      if (!prediction?.placeId) return response({ match: null });
      const match = {
        placeId: prediction.placeId,
        label: prediction.fullText,
        googleSession,
        expiresAt: Date.now() + 5 * 60_000,
      };
      return response({ match: { ...match, proof: signMatch(scope, match) } });
    }
    const { answer, match } = parsed.data;
    if (
      match.expiresAt <= Date.now() ||
      !timingSafeEqual(
        Buffer.from(signMatch(scope, match), 'hex'),
        Buffer.from(match.proof, 'hex')
      )
    ) {
      return result('match_expired', 409);
    }
    const object = await orchestrateEkaetteTurn({
      kind: 'delivery',
      label: match.label,
      answer,
      signal: request.signal,
    });
    return result(object.decision);
  } catch {
    return result('unclear', 503);
  }
}
