import 'server-only';
import { createPrivateKey, sign } from 'node:crypto';
import { z } from 'zod';

import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { publicQuestionProjection } from '@/app/api/chat/is-public-shopping-text';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { pendingContact } from './pending-contact';
import { publicShoppingScope } from './public-shopping-scope';
import { shoppingTurnContext } from './shopping-turn-context';

const advice = z.strictObject({
  priority: z.enum([
    'battery',
    'camera',
    'performance',
    'value',
    'storage',
    'display',
  ]),
});
export type PrivatePriority = z.infer<typeof advice>['priority'];

// The caller supplies the authenticated store, never a client-selected profile.
// There is deliberately no transcript, user identifier, or free-text result.
export async function interpretPrivately(
  merchantId: string,
  text: string,
  signal: AbortSignal
): Promise<PrivatePriority | undefined> {
  const key = process.env.EKAETTE_PRIVATE_SIGNING_KEY?.trim();
  if (
    !key ||
    signal.aborted ||
    !z.guid().safeParse(merchantId).success ||
    !text.trim() ||
    text.length > 700
  )
    return;
  try {
    const body = JSON.stringify({ merchantId, text });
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
    if (response.status !== 200) return;
    return advice.safeParse(await response.json()).data?.priority;
  } catch {
    return;
  }
}

export async function privateAdvice(
  merchantId: string,
  messages: readonly OgabasseyChatTurn[],
  signal: AbortSignal,
  prior?: ShoppingState
) {
  const current = messages.at(-1);
  if (
    !process.env.EKAETTE_PRIVATE_SIGNING_KEY ||
    current?.role !== 'user' ||
    pendingContact(messages)
  )
    return;
  const { exchange } = shoppingTurnContext([...messages]);
  if (!publicShoppingScope(exchange, prior)) return;
  const evidence = publicQuestionProjection(current.content);
  // No unbound number may leave this process. Expansion adds a family
  // name, never new digits. Unknown text stays available to the local model.
  if (
    evidence.replace(/[^\p{N}]/gu, '') !==
    current.content.replace(/[^\p{N}]/gu, '')
  )
    return;
  const priority = await interpretPrivately(
    merchantId,
    current.content,
    signal
  );
  if (!priority) return;
  const models = matchOgabasseyPhoneModels(evidence)
    .map((m) => m.model)
    .slice(0, 2);
  const capacities = Array.from(
    current.content.matchAll(/\b(16|32|64|128|256|512|1024|2048)\s*GB\b/giu),
    (m) => Number(m[1])
  ).slice(0, 2);
  return {
    priority,
    models,
    capacities,
    evidence,
  };
}
export type Advice = NonNullable<Awaited<ReturnType<typeof privateAdvice>>>;
export function adviceQuestion(advice: Advice) {
  return JSON.stringify({
    task: 'Answer the shopping question. The suggested priority is tentative. Preserve explicit constraints and negation, and prefer the shopper’s stated need over the inferred topic.',
    question: advice.evidence,
    priority: advice.priority,
    models: advice.models,
    capacityGB: advice.capacities,
  });
}

// Existing primary conversations keep their original permissions and context.
// This helper is never used to construct a public recovery request.
export function withAdvice<T extends { role: string; content: string }>(
  messages: T[],
  hint: Advice | undefined
) {
  if (!hint) return messages;
  return messages.map((turn, index) =>
    index === messages.length - 1 && turn.role === 'user'
      ? {
          ...turn,
          content: `${turn.content}\nSuggested shopping priority (tentative): ${hint.priority}`,
        }
      : turn
  );
}
