import type { ExpoPushMessage } from 'expo-server-sdk';
import { sendPushNotificationChunks } from '@/lib/expo-push-chunk-delivery';
import { createLazyExpoGetter } from '@/lib/expo-push-lazy-client';
import { getQuizExpoAccessToken } from './quiz-runtime-env';

const getExpo = createLazyExpoGetter(() => getQuizExpoAccessToken());
const sendPushNotifications = (messages: ExpoPushMessage[]) =>
  sendPushNotificationChunks(getExpo(), messages);

export const QUIZ_PUSH_BATCH_SIZE = 50;

type Claim = {
  event_id: string;
  claim_token: string;
  push_token: string;
  expires_at: string;
};

type Completion = {
  p_claim_token: string;
  p_ticket_id: string | null;
  p_outcome: 'accepted' | 'rejected' | 'unknown';
};

type RpcResult<T> = PromiseLike<{
  data: T | null;
  error: { code?: string } | null;
}>;

// Narrow adapter until the next generated Supabase types refresh.
export interface QuizPushRpcClient {
  rpc(
    name: 'quiz_go_live_claim_push',
    args: { p_limit: number }
  ): RpcResult<Claim[]>;
  rpc(name: 'quiz_go_live_finish_push', args: Completion): RpcResult<boolean>;
}

async function getCompletions(
  claims: Claim[],
  send: typeof sendPushNotifications,
  now: () => number
): Promise<Completion[]> {
  const live: { claim: Claim; message: ExpoPushMessage }[] = [];
  const completions: Completion[] = [];
  for (const claim of claims) {
    const expiration = Math.floor(Date.parse(claim.expires_at) / 1_000);
    if (!Number.isSafeInteger(expiration) || expiration * 1_000 <= now()) {
      completions.push({
        p_claim_token: claim.claim_token,
        p_ticket_id: null,
        p_outcome: 'rejected',
      });
      continue;
    }
    live.push({
      claim,
      message: {
        to: claim.push_token,
        title: 'Super Quiz is live',
        body: 'Tap to join the quiz.',
        data: { type: 'quiz_live', eventId: claim.event_id },
        channelId: 'general',
        sound: 'default',
        expiration,
      },
    });
  }
  if (live.length === 0) return completions;

  const result = await Promise.resolve()
    .then(() => send(live.map(({ message }) => message)))
    .catch(() => null);
  for (const [index, { claim }] of live.entries()) {
    const ticket = result?.tickets[index];
    const uncertain = !ticket || result?.syntheticTicketIndexes.has(index);
    completions.push({
      p_claim_token: claim.claim_token,
      p_ticket_id: !uncertain && ticket.status === 'ok' ? ticket.id : null,
      p_outcome: uncertain
        ? 'unknown'
        : ticket.status === 'ok'
          ? 'accepted'
          : 'rejected',
    });
  }
  return completions;
}

/** The DB reserves each dispatch once. Never repeat a provider call. */
export async function deliverQuizGoLivePush(
  client: QuizPushRpcClient,
  { send = sendPushNotifications, now = Date.now } = {}
) {
  const { data, error } = await client.rpc('quiz_go_live_claim_push', {
    p_limit: QUIZ_PUSH_BATCH_SIZE,
  });
  if (error?.code === 'PGRST202') return null;
  if (error || !data) throw new Error('Quiz push claim failed');
  const completions = await getCompletions(data, send, now);
  const outcomes = { accepted: 0, rejected: 0, unknown: 0 };
  for (const completion of completions) {
    outcomes[completion.p_outcome] += 1;
  }
  let failedCompletions = 0;
  for (let offset = 0; offset < completions.length; offset += 10) {
    const batch = completions.slice(offset, offset + 10);
    const results = await Promise.allSettled(
      batch.map(async (completion) => {
        const result = await client.rpc('quiz_go_live_finish_push', completion);
        if (result.error || result.data !== true) {
          throw new Error('Quiz push completion failed');
        }
      })
    );
    failedCompletions += results.filter(
      ({ status }) => status === 'rejected'
    ).length;
  }
  return { claimed: data.length, failedCompletions, outcomes };
}
