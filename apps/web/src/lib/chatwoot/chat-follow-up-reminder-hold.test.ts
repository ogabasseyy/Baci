import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { holdUnconfirmedChatFollowUpReminder } from './chat-follow-up-reminder-hold';
import { fakeReminderTable } from './chat-follow-up-reminder-table.test-support';

const input = {
  merchantId: 'c4a70000-0000-4000-8000-0000000000b1',
  conversationId: 7,
  dueAt: '2026-11-25T09:00:00.000Z',
  customerName: 'Ada',
  startedAt: '2026-11-24T12:00:00.000Z',
};

function fakeClient(errors: { remove?: unknown; upsert?: unknown } = {}) {
  const lt = vi.fn(async () => ({ error: errors.remove ?? null }));
  const neq = vi.fn(() => ({ lt }));
  const not = vi.fn(() => ({ neq }));
  const second = vi.fn(() => ({ not }));
  const first = vi.fn(() => ({ eq: second }));
  const remove = vi.fn(() => ({ eq: first }));
  const upsert = vi.fn(async () => ({ error: errors.upsert ?? null }));
  const from = vi.fn(() => ({ delete: remove, upsert }));
  const client = { from } as never;
  return { client, from, first, second, not, neq, lt, upsert };
}

describe('holdUnconfirmedChatFollowUpReminder', () => {
  it('drops only a handled reminder, then records the time without replacing a pending one', async () => {
    const { client, from, first, second, not, neq, lt, upsert } = fakeClient();

    await expect(
      holdUnconfirmedChatFollowUpReminder(client, input)
    ).resolves.toBe(true);

    expect(from).toHaveBeenCalledWith('chat_follow_up_reminders');
    expect(first).toHaveBeenCalledWith('merchant_id', input.merchantId);
    expect(second).toHaveBeenCalledWith('conversation_id', 7);
    expect(not).toHaveBeenCalledWith('processed_at', 'is', null);
    // A handled reminder for this very time keeps its history.
    expect(neq).toHaveBeenCalledWith('due_at', input.dueAt);
    // One recorded by a change received later is never removed.
    expect(lt).toHaveBeenCalledWith('change_started_at', input.startedAt);
    expect(upsert).toHaveBeenCalledWith(
      {
        merchant_id: input.merchantId,
        conversation_id: 7,
        due_at: input.dueAt,
        customer_name: 'Ada',
        change_started_at: input.startedAt,
      },
      { onConflict: 'merchant_id,conversation_id', ignoreDuplicates: true }
    );
  });

  it.each([
    ['removes a handled one an earlier change recorded', '10', input.dueAt],
    // A taken reminder may still be put back for a retry.
    [
      'bugfix: keeps one a later change recorded',
      '13',
      '2026-11-25T10:00:00.000Z',
    ],
  ])('%s', async (_label, hour, kept) => {
    const table = fakeReminderTable();
    const other = '2026-11-25T10:00:00.000Z';
    table.rows.push({
      id: 'id-0',
      revision: 'rev-0',
      merchant_id: input.merchantId,
      conversation_id: 7,
      due_at: other,
      customer_name: 'Ada',
      change_started_at: `2026-11-24T${hour}:00:00.000Z`,
      processed_at: '2026-11-25T10:00:05.000Z',
    });

    await holdUnconfirmedChatFollowUpReminder(table.client as never, input);

    expect(table.rows.map((row) => row.due_at)).toEqual([kept]);
  });

  it.each([
    ['the handled row cannot be removed', { remove: { message: 'down' } }],
    ['the write is refused', { upsert: { message: 'denied' } }],
  ])('reports failure when %s', async (_label, errors) => {
    const { client } = fakeClient(errors);
    await expect(
      holdUnconfirmedChatFollowUpReminder(client, input)
    ).resolves.toBe(false);
  });
});
