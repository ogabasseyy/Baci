import { describe, expect, it } from 'vitest';
import {
  decideChatAutoReply,
  isMerchantReply,
} from './chat-auto-reply-decision';

const event = (status: string | null, content: string | null = 'Hi') => ({
  content,
  conversation: { id: 5, status },
});

describe('decideChatAutoReply', () => {
  it('answers a customer message in a pending conversation', () => {
    expect(decideChatAutoReply(event('pending'))).toEqual({ action: 'reply' });
  });

  it.each([
    'open',
    'resolved',
    'snoozed',
    null,
  ])('stays silent when a person owns the conversation (%s)', (status) => {
    expect(decideChatAutoReply(event(status))).toEqual({
      action: 'skip',
      reason: 'not_pending',
    });
  });

  it('skips an empty message', () => {
    expect(decideChatAutoReply(event('pending', '   '))).toEqual({
      action: 'skip',
      reason: 'empty',
    });
    expect(decideChatAutoReply(event('pending', null)).action).toBe('skip');
  });

  it.each([
    'I want to speak to a human',
    'I do not want to speak to an agent',
    'What are customer service hours?',
    'Can a staff member pick this up?',
  ])('leaves message meaning to the shared decision: %s', (content) => {
    expect(decideChatAutoReply(event('pending', content))).toEqual({
      action: 'reply',
    });
  });
  it('still routes unreadable attachments to staff', () => {
    expect(
      decideChatAutoReply({ ...event('pending'), attachments: [{}] })
    ).toMatchObject({ action: 'handover', reason: 'customer_sent_attachment' });
  });
});
describe('isMerchantReply', () => {
  const base = { message_type: 'outgoing', private: false } as const;

  it('is a visible reply from staff', () => {
    expect(isMerchantReply({ ...base, sender: { type: 'user' } })).toBe(true);
  });

  it.each([
    ['the assistant bot', { ...base, sender: { type: 'agent_bot' } }],
    ['a private note', { ...base, private: true, sender: { type: 'user' } }],
    [
      'a customer message',
      { message_type: 'incoming', sender: { type: 'user' } },
    ],
    ['an unknown sender', { ...base, sender: null }],
    [
      'an automation rule message',
      {
        ...base,
        sender: { type: 'user' },
        content_attributes: { automation_rule_id: 4 },
      },
    ],
    [
      'a campaign message',
      {
        ...base,
        sender: { type: 'user' },
        additional_attributes: { campaign_id: 9 },
      },
    ],
  ])('is not %s', (_label, input) => {
    expect(isMerchantReply(input)).toBe(false);
  });
});

describe('decideChatAutoReply attachments', () => {
  const pending = { id: 1, status: 'pending', labels: [] };

  it('hands an attachment-only message to a person', () => {
    expect(
      decideChatAutoReply({
        content: '',
        attachments: [{ file_type: 'image' }],
        conversation: pending,
      })
    ).toEqual({ action: 'handover', reason: 'customer_sent_attachment' });
  });

  it('still skips an empty message with no attachment', () => {
    expect(
      decideChatAutoReply({ content: '  ', conversation: pending })
    ).toEqual({ action: 'skip', reason: 'empty' });
  });

  it('hands over a captioned attachment: the assistant cannot see the picture', () => {
    expect(
      decideChatAutoReply({
        content: 'how much is this?',
        attachments: [{ file_type: 'image' }],
        conversation: pending,
      })
    ).toEqual({ action: 'handover', reason: 'customer_sent_attachment' });
  });
});
