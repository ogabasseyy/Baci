import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import {
  clearQuizEdgeSession,
  getActiveQuizEdgeTicket,
  getQuizEdgeSession,
  type QuizEdgeCheckInSession,
  resolveActiveQuizEdgeTicket,
  resolveQuizEdgeSessionForAttempt,
  resolveQuizEdgeSessionForEvent,
  saveQuizEdgeAttemptSession,
  saveQuizEdgeSession,
} from '@/services/quiz-edge-session';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key: string) => store.get(key) ?? null),
      setItem: jest.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
      removeItem: jest.fn(async (key: string) => {
        store.delete(key);
      }),
      clear: jest.fn(async () => {
        store.clear();
      }),
    },
  };
});

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      store.delete(key);
    }),
  };
});

const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';
const EVENT_A = '11111111-1111-4111-8111-111111111111';
const EVENT_B = '33333333-3333-4333-8333-333333333333';

function makeSignedTicket(expiresAtMs: number): string {
  const payload = Buffer.from(JSON.stringify({ expiresAtMs })).toString(
    'base64url'
  );
  return `bqt1.${payload}.sig`;
}

function makeSession(
  overrides: Partial<QuizEdgeCheckInSession> = {}
): QuizEdgeCheckInSession {
  return {
    admissionId: '44444444-4444-4444-8444-444444444444',
    eventId: EVENT_A,
    merchantId: MERCHANT_ID,
    roomId: 'room-1',
    roomIndex: 0,
    leaderboardUsername: 'Ada',
    maxAttempts: 1,
    startsAt: '2026-12-01T09:00:00.000Z',
    endsAt: '2026-12-01T09:30:00.000Z',
    rulesVersion: 'v2',
    reused: false,
    backendMode: 'edge_rooms',
    edgeBaseUrl: 'https://quiz-edge.example.workers.dev',
    ticket: makeSignedTicket(Date.parse('2026-12-01T10:00:00.000Z')),
    expectedUserId: 'user-1',
    ...overrides,
  };
}

describe('quiz-edge-session merchant persistence', () => {
  beforeEach(async () => {
    clearQuizEdgeSession(EVENT_A, 'user-1');
    clearQuizEdgeSession(EVENT_B, 'user-1');
    await AsyncStorage.clear();
    jest.clearAllMocks();
  });

  it('hydrates a persisted merchant ticket from AsyncStorage after cold start', async () => {
    const persisted = makeSession();
    await AsyncStorage.setItem(
      `@baci/quiz-edge-merchant-latest:${MERCHANT_ID}`,
      JSON.stringify(persisted)
    );

    const nowMs = Date.parse('2026-12-01T09:10:00.000Z');
    expect(getActiveQuizEdgeTicket(nowMs, MERCHANT_ID, 'user-1')).toBeNull();
    expect(
      await resolveActiveQuizEdgeTicket(MERCHANT_ID, nowMs, 'user-1')
    ).toBe(persisted.ticket);
    expect(
      await AsyncStorage.getItem(
        `@baci/quiz-edge-merchant-latest:${MERCHANT_ID}`
      )
    ).toBeNull();
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      `quiz.edge.merchant.${MERCHANT_ID}.user-1`,
      expect.stringContaining(persisted.ticket),
      expect.any(Object)
    );
    // Subsequent synchronous lookup hits hydrated in-memory map
    expect(getActiveQuizEdgeTicket(nowMs, MERCHANT_ID, 'user-1')).toBe(
      persisted.ticket
    );
  });

  it('keeps the longest-lived merchant session persisted when overlapping events exist', async () => {
    const longer = makeSession({
      eventId: EVENT_A,
      endsAt: '2026-12-01T10:00:00.000Z',
      ticket: makeSignedTicket(Date.parse('2026-12-01T11:00:00.000Z')),
    });
    const shorter = makeSession({
      eventId: EVENT_B,
      endsAt: '2026-12-01T09:20:00.000Z',
      ticket: makeSignedTicket(Date.parse('2026-12-01T09:30:00.000Z')),
    });

    saveQuizEdgeSession(EVENT_A, longer);
    saveQuizEdgeSession(EVENT_B, shorter);

    const raw = await SecureStore.getItemAsync(
      `quiz.edge.merchant.${MERCHANT_ID}.user-1`
    );
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw as string).eventId).toBe(EVENT_A);

    // Clearing the shorter event preserves the longer event pointer
    clearQuizEdgeSession(EVENT_B, 'user-1');
    const afterClear = await SecureStore.getItemAsync(
      `quiz.edge.merchant.${MERCHANT_ID}.user-1`
    );
    expect(afterClear).not.toBeNull();
    expect(JSON.parse(afterClear as string).eventId).toBe(EVENT_A);
  });

  it('rejects expired tickets and malformed persisted JSON gracefully', async () => {
    const expired = makeSession({
      ticket: makeSignedTicket(Date.parse('2026-12-01T09:05:00.000Z')),
    });
    await AsyncStorage.setItem(
      `@baci/quiz-edge-merchant-latest:${MERCHANT_ID}`,
      JSON.stringify(expired)
    );
    expect(
      await resolveActiveQuizEdgeTicket(
        MERCHANT_ID,
        Date.parse('2026-12-01T09:10:00.000Z'),
        'user-1'
      )
    ).toBeNull();

    clearQuizEdgeSession(EVENT_A, 'user-1');
    await AsyncStorage.setItem(
      `@baci/quiz-edge-merchant-latest:${MERCHANT_ID}`,
      '{invalid-json'
    );
    expect(
      await resolveActiveQuizEdgeTicket(
        MERCHANT_ID,
        Date.parse('2026-12-01T09:10:00.000Z'),
        'user-1'
      )
    ).toBeNull();
  });
});

it('prevents signed-out and switched accounts from reading an in-memory or persisted ticket', async () => {
  const owner = makeSession({ expectedUserId: 'owner' });
  jest.mocked(AsyncStorage.setItem).mockClear();
  const nowMs = Date.parse('2026-12-01T09:10:00.000Z');
  saveQuizEdgeSession(EVENT_A, owner);
  await saveQuizEdgeAttemptSession('account-swap', owner);
  await expect(
    resolveActiveQuizEdgeTicket(MERCHANT_ID, nowMs)
  ).resolves.toBeNull();
  await expect(
    resolveActiveQuizEdgeTicket(MERCHANT_ID, nowMs, 'other')
  ).resolves.toBeNull();
  await expect(
    resolveQuizEdgeSessionForEvent(EVENT_A)
  ).resolves.toBeUndefined();
  await expect(
    resolveQuizEdgeSessionForEvent(EVENT_A, 'other')
  ).resolves.toBeUndefined();
  await expect(
    resolveQuizEdgeSessionForAttempt('account-swap')
  ).resolves.toBeUndefined();
  await expect(
    resolveQuizEdgeSessionForAttempt('account-swap', 'other')
  ).resolves.toBeUndefined();
  await expect(
    resolveQuizEdgeSessionForAttempt('account-swap', 'owner')
  ).resolves.toEqual(owner);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  clearQuizEdgeSession(EVENT_A, 'owner');
});

it('migrates exact-owned attempt records and refuses anonymous legacy records', async () => {
  const owner = makeSession({ expectedUserId: 'owner' });
  const ownedKey = '@baci/quiz-edge-attempt:legacy-owned';
  await AsyncStorage.setItem(ownedKey, JSON.stringify(owner));
  await expect(
    resolveQuizEdgeSessionForAttempt('legacy-owned', 'other')
  ).resolves.toBeUndefined();
  await expect(AsyncStorage.getItem(ownedKey)).resolves.toBeTruthy();
  await expect(
    resolveQuizEdgeSessionForAttempt('legacy-owned', 'owner')
  ).resolves.toMatchObject(owner);
  await expect(AsyncStorage.getItem(ownedKey)).resolves.toBeNull();
  await AsyncStorage.setItem(
    '@baci/quiz-edge-attempt:legacy-anon',
    JSON.stringify({ ...owner, expectedUserId: undefined })
  );
  await expect(
    resolveQuizEdgeSessionForAttempt('legacy-anon', 'owner')
  ).resolves.toBeUndefined();
  clearQuizEdgeSession(EVENT_A, 'owner');
});

it('refuses expired event tickets while retaining attempt recovery metadata', async () => {
  const now = jest
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse('2026-12-01T09:05:00.000Z'));
  const owner = makeSession({
    expectedUserId: 'expiry-owner',
    ticket: makeSignedTicket(Date.parse('2026-12-01T09:10:00.000Z')),
  });
  try {
    saveQuizEdgeSession(EVENT_A, owner);
    await saveQuizEdgeAttemptSession('expired-attempt', owner);
    expect(getQuizEdgeSession(EVENT_A, 'expiry-owner')).toEqual(owner);
    now.mockReturnValue(Date.parse('2026-12-01T09:10:00.000Z'));
    expect(getQuizEdgeSession(EVENT_A, 'expiry-owner')).toBeUndefined();
    await expect(
      resolveQuizEdgeSessionForEvent(EVENT_A, 'expiry-owner')
    ).resolves.toBeUndefined();
    await expect(
      resolveQuizEdgeSessionForAttempt('expired-attempt', 'expiry-owner')
    ).resolves.toEqual(owner);

    const coldOwner = { ...owner, expectedUserId: 'cold-expiry-owner' };
    await SecureStore.setItemAsync(
      `quiz.edge.event.${EVENT_A}.cold-expiry-owner`,
      JSON.stringify(coldOwner)
    );
    await expect(
      resolveQuizEdgeSessionForEvent(EVENT_A, 'cold-expiry-owner')
    ).resolves.toBeUndefined();
  } finally {
    clearQuizEdgeSession(EVENT_A, 'expiry-owner');
    now.mockRestore();
  }
});

it('clears only the rejected event ticket and preserves the stored attempt association', async () => {
  const clock = jest
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse('2026-12-01T09:05:00.000Z'));
  const eventId = '55555555-5555-4555-8555-555555555555';
  const owner = makeSession({ eventId, expectedUserId: 'owner' });
  saveQuizEdgeSession(eventId, owner);
  await saveQuizEdgeAttemptSession('accepted-attempt', owner);
  expect(getQuizEdgeSession(eventId, 'owner')).toBe(owner);
  await clearQuizEdgeSession(eventId, 'owner', owner.ticket);
  expect(getQuizEdgeSession(eventId, 'owner')).toBeUndefined();
  await expect(
    resolveQuizEdgeSessionForAttempt('accepted-attempt', 'owner')
  ).resolves.toEqual(owner);
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(
    `quiz.edge.event.${eventId}.owner`
  );
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalledWith(
    'quiz.edge.attempt.accepted-attempt.owner'
  );
  clock.mockRestore();
});
