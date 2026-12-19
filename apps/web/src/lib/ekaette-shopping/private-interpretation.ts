import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createPrivateKey, sign } from 'node:crypto';
import { z } from 'zod';

import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { canInterpret, turnBoundary } from './public-shopping-scope';
import { spendingAnswer } from './read-shopping-amounts';

// A successful non-shopping conversation is neither a shopping hint
// nor an unresolved support case. In particular, respect a refusal.
const conversation = z.strictObject({
  action: z.literal('conversation'),
  priority: z.null(),
  subject: z.null(),
});
const advice = z.strictObject({
  action: z.enum([
    'handoff',
    'price',
    'stock',
    'technical',
    'compare',
    'recommend',
    'explain',
    'inspection',
    'preference',
  ]),
  priority: z
    .enum([
      'battery',
      'camera',
      'performance',
      'value',
      'storage',
      'display',
      'sim',
      'water_resistance',
      'expandable_storage',
    ])
    .nullable(),
  subject: z.enum(['first', 'second', 'original', 'recommendation']).nullable(),
});
export type Advice = z.infer<typeof advice>;

// The caller supplies the authenticated store, never a client-selected profile.
// There is deliberately no transcript, user identifier, or free-text result.
export async function interpretPrivately(
  merchantId: string,
  text: string,
  signal: AbortSignal
): Promise<Advice | undefined> {
  const key = process.env.EKAETTE_PRIVATE_SIGNING_KEY?.trim();
  if (
    signal.aborted ||
    !z.guid().safeParse(merchantId).success ||
    !text.trim() ||
    text.length > 700
  )
    return;
  if (!key) {
    interpretations.getStore()?.failed.add(merchantId);
    return;
  }
  try {
    const body = JSON.stringify({ merchantId, text, task: 'frame' });
    const stamp = String(Math.floor(Date.now() / 1000));
    const signature = sign(
      null,
      Buffer.from(`baci.private.v1.${stamp}.${body}`),
      createPrivateKey({
        key: Buffer.from(key, 'base64'),
        format: 'der',
        type: 'pkcs8',
      })
    );
    const response = await fetch(
      'https://api.ekaette.site/api/v1/private/interpret',
      {
        method: 'POST',
        cache: 'no-store',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          'x-baci-time': stamp,
          'x-baci-signature': signature.toString('hex'),
        },
        body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(950)]),
      }
    );
    // An abstention is a valid decision. Transport and protocol failures
    // instead need the channel's offline support path.
    if (response.status === 204) {
      interpretations.getStore()?.abstained.add(merchantId);
      return;
    }
    if (response.status === 200) {
      const raw: unknown = await response.json();
      if (conversation.safeParse(raw).success) return;
      const frame = advice.safeParse(raw);
      if (frame.success) return frame.data;
    }
  } catch {
    // Keep response bodies and transport errors out of telemetry.
  }
  if (!signal.aborted) interpretations.getStore()?.failed.add(merchantId);
}

// One verified tenant per incoming turn. The scope surrounds both the
// orchestrator and its channel fallback. Cache abstentions and failures too.
const interpretations = new AsyncLocalStorage<{
  byMerchant: Map<string, Promise<Advice | undefined>>;
  failed: Set<string>;
  abstained: Set<string>;
}>();
export function privateWorkerAbstained(merchantId: string) {
  return interpretations.getStore()?.abstained.has(merchantId) ?? false;
}
export function privateWorkerUnavailable(merchantId: string) {
  return interpretations.getStore()?.failed.has(merchantId) ?? false;
}
export function withPrivateInterpretation<T>(handle: () => T): T {
  return interpretations.run(
    { byMerchant: new Map(), failed: new Set(), abstained: new Set() },
    handle
  );
}

export function privateAdvice(...args: Parameters<typeof adviseTurn>) {
  const scope = interpretations.getStore()?.byMerchant;
  const merchantId = args[0];
  const cached = scope?.get(merchantId);
  if (cached) return cached;
  const result = Promise.resolve(adviseTurn(...args));
  scope?.set(merchantId, result);
  return result;
}
function adviseTurn(
  merchantId: string,
  messages: readonly OgabasseyChatTurn[],
  signal: AbortSignal,
  prior?: ShoppingState
) {
  const current = messages.at(-1);
  if (!current || !canInterpret(messages)) return;
  // A pending answer containing only money belongs to the local currency
  // parser. No assistant history, identity or checkpoint goes to the worker.
  if (
    prior?.coaching?.missingDecisionInput === 'budget' &&
    spendingAnswer(current.content, prior.budget?.currency ?? 'NGN')
  )
    return;
  const result = interpretPrivately(merchantId, current.content, signal);
  // A protected exchange can change ownership only. Shopping hints
  // cannot reopen the preceding account or payment conversation.
  return turnBoundary(messages) === 'workflow'
    ? result.then((frame) => (frame?.action === 'handoff' ? frame : undefined))
    : result;
}

// Existing primary conversations keep their original permissions and context.
// This helper is never used to construct a public recovery request.
export function withAdvice<T extends { role: string; content: string }>(
  messages: T[],
  hint: Advice | undefined
) {
  if (!hint?.priority) return messages;
  return messages.map((turn, index) =>
    index === messages.length - 1 && turn.role === 'user'
      ? {
          ...turn,
          content: `${turn.content}\nSuggested shopping priority (tentative): ${hint.priority}`,
        }
      : turn
  );
}
