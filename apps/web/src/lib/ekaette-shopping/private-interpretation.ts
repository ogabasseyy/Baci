import 'server-only';
import { createPrivateKey, sign } from 'node:crypto';
import { z } from 'zod';

import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { canInterpret } from './public-shopping-scope';

const advice = z.strictObject({
  action: z.enum([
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
    .enum(['battery', 'camera', 'performance', 'value', 'storage', 'display'])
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
    !key ||
    signal.aborted ||
    !z.guid().safeParse(merchantId).success ||
    !text.trim() ||
    text.length > 700
  )
    return;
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
    if (response.status !== 200) return;
    return advice.safeParse(await response.json()).data;
  } catch {
    return;
  }
}

export function privateAdvice(
  merchantId: string,
  messages: readonly OgabasseyChatTurn[],
  signal: AbortSignal,
  prior?: ShoppingState
) {
  const current = messages.at(-1);
  if (!current || !canInterpret(messages, prior)) return;
  // A pending answer containing only money belongs to the local currency
  // parser. No assistant history, identity or checkpoint goes to the worker.
  if (
    prior?.coaching?.missingDecisionInput === 'budget' &&
    current.content.trim().split(/\s+/u).length === 1
  )
    return;
  return interpretPrivately(merchantId, current.content, signal);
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
