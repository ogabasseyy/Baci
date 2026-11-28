// Two team members changing one chat's follow-up at nearly the same moment, run
// through the real route and reminder modules against an in-memory table.
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeReminderTable } from '@/lib/chatwoot/chat-follow-up-reminder-table.test-support';

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  update: vi.fn(),
  read: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/chatwoot/merchant-inbox-request', () => ({
  resolveMerchantInboxRequest: mocks.resolve,
  merchantInboxError: (status: number, error: string, code: string) =>
    NextResponse.json({ error, code }, { status }),
  merchantInboxJson: (body: unknown) => NextResponse.json(body),
}));
vi.mock('@/lib/chatwoot/merchant-inbox-client', () => ({
  getMerchantInboxConversation: mocks.read,
}));
vi.mock('@/lib/chatwoot/merchant-inbox-manage-client', () => ({
  updateMerchantInboxConversation: mocks.update,
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: async () => ({ valid: true }),
}));

import { PATCH } from './route';

const merchantId = 'c4a70000-0000-4000-8000-0000000000b1';
const nine = '2026-11-25T09:00:00.000Z';
const ten = '2026-11-25T10:00:00.000Z';
const justAfterNine = '2026-11-25T09:00:30.000Z';
/** A customer message reopens a snoozed chat; the follow-up label stays. */
const reopened = { status: 'open', followUp: true, snoozedUntil: null };

type Change = { followUpAt: string | null };

let table: ReturnType<typeof fakeReminderTable>;
let engine: Record<string, unknown>;
/** Each change reaches the server a second after the one before. */
let received: number;

/** The engine is sent, and shows, whole seconds only. */
const snoozed = (until: string) => ({
  status: 'snoozed',
  followUp: true,
  snoozedUntil: new Date(
    Math.floor(Date.parse(until) / 1000) * 1000
  ).toISOString(),
});
const cleared = { status: 'open', followUp: false, snoozedUntil: null };
const shown = () => ({
  ok: true,
  conversation: { id: 7, customerName: 'Ada', ...engine },
});
const dueTimes = () => table.rows.map((row) => row.due_at);

const patch = (change: Change) => {
  received += 1000;
  vi.setSystemTime(received);
  return PATCH(
    new NextRequest(
      'https://app.example.test/api/merchant/inbox/conversations/7',
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(change),
      }
    ),
    { params: Promise.resolve({ conversationId: '7' }) }
  );
};

/** The engine takes the change and answers with what it shows right then. */
const apply = (change: Change) => {
  engine = change.followUpAt ? snoozed(change.followUpAt) : cleared;
  return shown();
};

/**
 * `older` is applied and read back by the engine, then `newer` runs from start
 * to finish (and `meanwhile` may change the chat) before `older` gets to write
 * its reminder.
 */
async function overtaken(
  older: Change,
  newer: Change,
  meanwhile?: typeof reopened
) {
  mocks.update.mockImplementationOnce(async () => {
    const answer = apply(older);
    mocks.update.mockImplementationOnce(async () => apply(newer));
    await patch(newer);
    if (meanwhile) engine = meanwhile;
    return answer;
  });
  await patch(older);
}

beforeEach(async () => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  received = Date.parse('2026-11-24T12:00:00.000Z');
  table = fakeReminderTable();
  engine = cleared;
  mocks.read.mockImplementation(async () => shown());
  mocks.resolve.mockResolvedValue({
    ok: true,
    binding: { merchantId },
    supabase: table.client,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('bugfix: two team members changing one follow-up at the same moment', () => {
  const existing = async (until: string) => {
    mocks.update.mockImplementationOnce(async () =>
      apply({ followUpAt: until })
    );
    await patch({ followUpAt: until });
  };

  it('an older clear does not delete the newer reminder', async () => {
    await existing(nine);
    await overtaken({ followUpAt: null }, { followUpAt: ten });
    expect(dueTimes()).toEqual([ten]);
  });

  it('an older clear does not delete a newer save of the same time', async () => {
    await existing(nine);
    await overtaken({ followUpAt: null }, { followUpAt: nine });
    expect(dueTimes()).toEqual([nine]);
  });

  it('an older save does not replace the newer reminder', async () => {
    await existing('2026-11-25T08:00:00.000Z');
    await overtaken({ followUpAt: nine }, { followUpAt: ten });
    expect(dueTimes()).toEqual([ten]);
  });

  it('an older save does not replace a newer first reminder', async () => {
    await overtaken({ followUpAt: nine }, { followUpAt: ten });
    expect(dueTimes()).toEqual([ten]);
  });

  it('an older save does not replace a newer one set seconds later', async () => {
    await existing('2026-11-25T08:00:00.000Z');
    await overtaken({ followUpAt: nine }, { followUpAt: justAfterNine });
    expect(dueTimes()).toEqual([justAfterNine]);
  });

  it('an older save cannot tell itself from a newer one within the same second', async () => {
    await existing('2026-11-25T08:00:00.000Z');
    await overtaken(
      { followUpAt: '2026-11-25T09:00:00.100Z' },
      { followUpAt: '2026-11-25T09:00:00.900Z' }
    );
    // Both are one snooze to the engine, so they are one reminder.
    expect(dueTimes()).toEqual([nine]);
  });

  it.each([
    ['save', { followUpAt: nine }],
    ['clear', { followUpAt: null }],
  ])('an older %s leaves the newer reminder when the chat has reopened', async (_label, older) => {
    await existing('2026-11-25T08:00:00.000Z');
    await overtaken(older, { followUpAt: ten }, reopened);
    expect(dueTimes()).toEqual([ten]);
  });

  it.each([
    ['a chat with a reminder', true],
    ['a chat without one', false],
  ])('the newer save still lands when the older one writes first, on %s', async (_label, hasReminder) => {
    await olderWritesFirst(hasReminder, ten);
  });

  it('the newer save still lands when it is only seconds after the older', async () => {
    await olderWritesFirst(true, justAfterNine);
  });

  it.each([
    ['a later time', true, nine, ten],
    ['an earlier time', true, ten, nine],
    ['a first reminder', false, nine, ten],
  ])('the newer save still lands with %s when the chat reopens before it writes', async (_label, hasReminder, first, later) => {
    await olderWritesFirst(hasReminder, later, { first, meanwhile: reopened });
  });

  /** Sends each change in turn; none writes its reminder until released. */
  async function inFlight(...changes: Change[]) {
    const answers: Array<() => void> = [];
    const releases: Array<() => Promise<void>> = [];
    for (const change of changes) {
      mocks.update.mockImplementationOnce(() => {
        const answer = apply(change);
        return new Promise((resolve) => answers.push(() => resolve(answer)));
      });
      const done = patch(change);
      const index = releases.length;
      await vi.waitFor(() => expect(answers).toHaveLength(index + 1));
      releases.push(async () => {
        answers[index]();
        await done;
      });
    }
    return releases;
  }

  it('bugfix: a later save of an equal time is not forgotten when the chat then reopens', async () => {
    await existing('2026-11-25T08:00:00.000Z');
    const [first, second, third] = await inFlight(
      { followUpAt: nine },
      { followUpAt: ten },
      { followUpAt: nine }
    );
    await first();
    await third();
    engine = reopened;
    await second();
    expect(dueTimes()).toEqual([nine]);
  });

  async function olderWritesFirst(
    hasReminder: boolean,
    later: string,
    {
      first = nine,
      meanwhile,
    }: { first?: string; meanwhile?: typeof reopened } = {}
  ) {
    if (hasReminder) await existing('2026-11-25T08:00:00.000Z');
    const [older, newer] = await inFlight(
      { followUpAt: first },
      { followUpAt: later }
    );
    await older();
    if (meanwhile) engine = meanwhile;
    await newer();

    expect(dueTimes()).toEqual([later]);
  }
});
