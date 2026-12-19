import { describe, expect, it } from 'vitest';
import {
  binding,
  draft,
  event,
  mocks,
  recordMerchantTakeover,
  runChatAutoReply,
} from './chat-auto-reply.test-support';

describe('recordMerchantTakeover', () => {
  const staff = (status: string) =>
    event({
      message_type: 'outgoing',
      sender: { name: 'Staff', type: 'user' },
      conversation: { id: 7, status, labels: ['handled-by-ai', 'vip'] },
    });

  it('moves a pending conversation to the queue and switches the label', async () => {
    expect(await recordMerchantTakeover(binding, staff('pending'))).toBe(
      'replied'
    );
    expect(mocks.status).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      status: 'open',
    });
    expect(mocks.labels).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      labels: ['vip', 'handled-by-merchant'],
    });
  });

  it('reports failure when the queue move fails, so the assistant is not left running', async () => {
    mocks.status.mockResolvedValue(false);
    expect(await recordMerchantTakeover(binding, staff('pending'))).toBe(
      'failed'
    );
    expect(mocks.labels).toHaveBeenCalledOnce();
  });

  it('only relabels a conversation that is already open', async () => {
    mocks.snapshot.mockResolvedValueOnce({ status: 'open', labels: [] });
    await recordMerchantTakeover(binding, staff('open'));
    expect(mocks.status).not.toHaveBeenCalled();
    expect(mocks.labels).toHaveBeenCalledOnce();
  });

  it('ignores the assistant bot and private notes', async () => {
    const bot = event({
      message_type: 'outgoing',
      sender: { type: 'agent_bot' },
    });
    expect(await recordMerchantTakeover(binding, bot)).toBe('skipped');
    expect(mocks.labels).not.toHaveBeenCalled();
  });
});
it('retains the server checkpoint on the existing staff handover acknowledgement', async () => {
  const shoppingState = {
    version: 1,
    targets: [],
    budget: { amount: 300000, currency: 'NGN', exclusive: false },
    checkpoint: 'ek1.00000000-0000-4000-8000-000000000001',
  };
  mocks.generate.mockResolvedValueOnce({
    ...draft({ needsHuman: true, reply: '' }),
    shoppingState,
  });
  expect(await runChatAutoReply(binding, event())).toBe('handed_over');
  expect(mocks.post.mock.calls[0][1].contentAttributes).toEqual({
    ekaette_shopping_state: shoppingState,
  });
});
it('does not interpret a reply when the prior checkout context cannot be read', async () => {
  mocks.history.mockResolvedValueOnce(null);
  expect(await runChatAutoReply(binding, event())).toBe('handed_over');
  expect(mocks.generate).not.toHaveBeenCalled();
});
it.each([
  'history',
  'generation',
] as const)('skips superseded messages after a failed %s read', async (phase) => {
  mocks[phase === 'history' ? 'history' : 'generate'].mockRejectedValueOnce(
    new Error('unavailable')
  );
  mocks.latest.mockResolvedValueOnce(false);
  expect(await runChatAutoReply(binding, event())).toBe('skipped');
  expect(mocks.latest).toHaveBeenCalledOnce();
  expect(mocks.status).not.toHaveBeenCalled();
  expect(mocks.post).not.toHaveBeenCalled();
  expect(mocks.labels).not.toHaveBeenCalled();
  if (phase === 'history') expect(mocks.generate).not.toHaveBeenCalled();
});
