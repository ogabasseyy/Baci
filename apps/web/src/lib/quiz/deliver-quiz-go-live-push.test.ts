import { describe, expect, it, vi } from 'vitest';
import {
  deliverQuizGoLivePush,
  type QuizPushRpcClient,
} from './deliver-quiz-go-live-push';

const now = Date.parse('2026-12-11T09:00:00Z');
const eventId = '6fe9e05a-6d5a-4ed0-9a58-5b6a8e35ebea';
const claims = [0, 1, 2, 3, 4].map((index) => ({
  event_id: eventId,
  claim_token: `claim-${index}`,
  push_token: `ExponentPushToken[token-${index}]`,
  expires_at: new Date(index === 0 ? now : now + 45_000).toISOString(),
}));

function mockClient() {
  const rpc = vi.fn();
  rpc.mockResolvedValueOnce({ data: claims, error: null });
  rpc.mockResolvedValue({ data: true, error: null });
  return { client: { rpc } as QuizPushRpcClient, rpc };
}

describe('deliverQuizGoLivePush', () => {
  it('sends only live claims, with generic copy and a bounded expiration', async () => {
    const { client, rpc } = mockClient();
    const send = vi.fn().mockResolvedValue({
      tickets: [
        { status: 'ok', id: 'receipt' },
        { status: 'error', message: 'token info' },
        { status: 'error', message: 'transport info' },
        undefined,
      ],
      deliveryUncertain: true,
      syntheticTicketIndexes: new Set([2]),
    });
    await expect(
      deliverQuizGoLivePush(client, { send, now: () => now })
    ).resolves.toEqual({
      claimed: 5,
      failedCompletions: 0,
      outcomes: { accepted: 1, rejected: 2, unknown: 2 },
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      claims.slice(1).map((claim) => ({
        to: claim.push_token,
        title: 'Super Quiz is live',
        body: 'Tap to join the quiz.',
        data: { type: 'quiz_live', eventId },
        channelId: 'general',
        sound: 'default',
        expiration: (now + 45_000) / 1_000,
      }))
    );
    expect(rpc.mock.calls.slice(1).map(([, args]) => args)).toEqual([
      { p_claim_token: 'claim-0', p_ticket_id: null, p_outcome: 'rejected' },
      {
        p_claim_token: 'claim-1',
        p_ticket_id: 'receipt',
        p_outcome: 'accepted',
      },
      { p_claim_token: 'claim-2', p_ticket_id: null, p_outcome: 'rejected' },
      { p_claim_token: 'claim-3', p_ticket_id: null, p_outcome: 'unknown' },
      { p_claim_token: 'claim-4', p_ticket_id: null, p_outcome: 'unknown' },
    ]);
  });

  it('records an ambiguous send and never repeats it when completion fails', async () => {
    const { client, rpc } = mockClient();
    rpc.mockResolvedValue({ data: null, error: { code: 'offline' } });
    const send = vi.fn().mockRejectedValue(new Error('network'));
    await expect(
      deliverQuizGoLivePush(client, { send, now: () => now })
    ).resolves.toEqual({
      claimed: 5,
      failedCompletions: 5,
      outcomes: { accepted: 0, rejected: 1, unknown: 4 },
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('quiz_go_live_finish_push', {
      p_claim_token: 'claim-1',
      p_ticket_id: null,
      p_outcome: 'unknown',
    });
  });

  it('handles migration rollout before the claim RPC is available', async () => {
    const { client, rpc } = mockClient();
    rpc
      .mockReset()
      .mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    const send = vi.fn();
    await expect(deliverQuizGoLivePush(client, { send })).resolves.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});
