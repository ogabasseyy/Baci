import { describe, expect, it } from 'vitest';
import {
  binding,
  draft,
  event,
  mocks,
  requestHandoff,
  runChatAutoReply,
} from './chat-auto-reply.test-support';

describe('runChatAutoReply', () => {
  it('replies and records the conversation as handled by the assistant', async () => {
    expect(await runChatAutoReply(binding, event())).toBe('replied');
    expect(mocks.post).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      content: 'Yes, it is in stock.',
    });
    expect(mocks.labels).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      labels: ['vip', 'handled-by-ai'],
    });
    expect(mocks.status).not.toHaveBeenCalled();
  });

  it('clears the merchant label when the assistant resumes a conversation', async () => {
    mocks.snapshot.mockResolvedValue({
      status: 'pending',
      labels: ['vip', 'handled-by-merchant'],
    });
    await runChatAutoReply(binding, event());
    expect(mocks.labels).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      labels: ['vip', 'handled-by-ai'],
    });
  });

  it('merges against the live labels, not the webhook snapshot', async () => {
    mocks.snapshot.mockResolvedValue({
      status: 'pending',
      labels: ['vip', 'refund-risk'],
    });
    await runChatAutoReply(binding, event());
    expect(mocks.labels).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      labels: ['vip', 'refund-risk', 'handled-by-ai'],
    });
  });

  it('does not talk over a person who replied while the model was working', async () => {
    mocks.snapshot.mockResolvedValue({ status: 'open', labels: [] });
    expect(await runChatAutoReply(binding, event())).toBe('skipped');
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.labels).not.toHaveBeenCalled();
  });

  it('does not reply when the live conversation cannot be read', async () => {
    mocks.snapshot.mockResolvedValue(null);
    expect(await runChatAutoReply(binding, event())).toBe('skipped');
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('stays quiet when the customer wrote again while the model was working', async () => {
    mocks.latest.mockResolvedValue(false);
    expect(await runChatAutoReply(binding, event())).toBe('skipped');
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('hands over when the reply is rejected so the conversation is not left pending', async () => {
    mocks.post.mockResolvedValueOnce(false).mockResolvedValue(true);
    expect(await runChatAutoReply(binding, event())).toBe('handed_over');
    expect(mocks.status).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      status: 'open',
    });
  });

  it('drops the assistant label when it hands over, so only one owner label is set', async () => {
    requestHandoff();
    mocks.snapshot.mockResolvedValue({
      status: 'pending',
      labels: ['vip', 'handled-by-ai'],
    });
    await runChatAutoReply(binding, event({ content: 'agent please' }));
    expect(mocks.labels).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      labels: ['vip', 'needs-human'],
    });
  });

  it('does not overwrite a takeover that happened after the reply was sent', async () => {
    mocks.snapshot
      .mockResolvedValueOnce({ status: 'pending', labels: ['vip'] })
      .mockResolvedValue({
        status: 'open',
        labels: ['vip', 'handled-by-merchant'],
      });
    expect(await runChatAutoReply(binding, event())).toBe('replied');
    expect(mocks.labels).not.toHaveBeenCalled();
  });

  it('hands an attachment-only message to a person instead of waiting silently', async () => {
    const photo = event({ content: '', attachments: [{ file_type: 'image' }] });
    expect(await runChatAutoReply(binding, photo)).toBe('handed_over');
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.status).toHaveBeenCalledOnce();
  });

  it('cuts a very long customer message before it reaches the model', async () => {
    await runChatAutoReply(binding, event({ content: 'x'.repeat(50_000) }));
    expect(mocks.generate.mock.calls[0][0].question).toHaveLength(2000);
  });

  it('does nothing when a person owns the conversation', async () => {
    const open = event({ conversation: { id: 7, status: 'open', labels: [] } });
    expect(await runChatAutoReply(binding, open)).toBe('skipped');
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('hands over after the shared decision when the customer wants a person', async () => {
    requestHandoff();
    const wants = event({ content: 'let me talk to a human' });
    expect(await runChatAutoReply(binding, wants)).toBe('handed_over');
    expect(mocks.generate).toHaveBeenCalledOnce();
    expect(mocks.status).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      status: 'open',
    });
    expect(mocks.labels).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      labels: ['vip', 'needs-human'],
    });
  });

  it('tells the customer, opens the queue and leaves a private staff note', async () => {
    requestHandoff();
    await runChatAutoReply(binding, event({ content: 'real person please' }));
    const [told, note] = mocks.post.mock.calls.map((call) => call[1]);
    expect(told.content).toMatch(/passing this to our team/i);
    expect(told.isPrivate).toBeUndefined();
    expect(note.isPrivate).toBe(true);
    expect(mocks.status).toHaveBeenCalledOnce();
  });

  it('does not tell the customer a person is coming when the queue move fails', async () => {
    requestHandoff();
    mocks.status.mockResolvedValue(false);
    expect(
      await runChatAutoReply(binding, event({ content: 'agent please' }))
    ).toBe('failed');
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.labels).not.toHaveBeenCalled();
  });

  it('hands over when confidence is low and never sends the guess', async () => {
    mocks.generate.mockResolvedValue(draft({ confidence: 0.3 }));
    expect(await runChatAutoReply(binding, event())).toBe('handed_over');
    expect(
      mocks.post.mock.calls.some(
        (call) => call[1].content === 'Yes, it is in stock.'
      )
    ).toBe(false);
  });

  it('hands over when the model says the question needs a person', async () => {
    mocks.generate.mockResolvedValue(draft({ needsHuman: true, reply: '' }));
    expect(await runChatAutoReply(binding, event())).toBe('handed_over');
  });

  it('hands over when the model is unavailable or rate limited', async () => {
    mocks.generate.mockResolvedValue({ ok: false, reason: 'rate_limited' });
    expect(await runChatAutoReply(binding, event())).toBe('handed_over');
  });

  it('reports failure when the reply could not be posted, without labelling', async () => {
    mocks.post.mockResolvedValue(false);
    mocks.status.mockResolvedValue(false);
    expect(await runChatAutoReply(binding, event())).toBe('failed');
    expect(mocks.labels).not.toHaveBeenCalled();
  });
});
