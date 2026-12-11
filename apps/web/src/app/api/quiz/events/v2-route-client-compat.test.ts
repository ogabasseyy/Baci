import { quizV2EventsResponseSchema } from '@baci/shared/schemas';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetQuizV2RuntimeCheckForTests } from '@/app/api/quiz/_shared/quiz-v2-contract';
import { requireQuizUser } from '@/app/api/quiz/_shared/route-auth';
import { QUIZ_CLIENT_FEATURES_HEADER } from './omit-default-quiz-event-fields';
import { getQuizEventsV2 } from './v2-route';

vi.mock('@/app/api/quiz/_shared/route-auth', async () => {
  const actual = await vi.importActual<
    typeof import('@/app/api/quiz/_shared/route-auth')
  >('@/app/api/quiz/_shared/route-auth');
  return { ...actual, requireQuizUser: vi.fn() };
});

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';

// Keys added to the shared strict event contract in PR #4765. Clients built
// before it reject any of them and fail the whole events list.
const POST_4765_KEYS = [
  'audioTitle',
  'audioUrl',
  'sponsorProductSlug',
  'sponsorTagline',
  'studyNotes',
  'timerMode',
] as const;

function baseEvent(id: string) {
  return {
    contractVersion: 2,
    endsAt: '2026-08-05T10:05:00.000Z',
    id,
    liveWindowSeconds: 300,
    maxAttempts: 1,
    maximumPlaySeconds: 200,
    mode: 'live',
    prizeName: 'iPhone XR',
    prizeProduct: {
      condition: 'refurbished',
      id: '33333333-3333-4333-8333-333333333333',
      imageUrl: 'https://cdn.test/iphone.jpg',
      name: 'iPhone XR',
      variantId: null,
    },
    questionCount: 20,
    resultsPublishedAt: null,
    rulesVersion: 'rules-v1',
    startsAt: '2026-08-05T10:00:00.000Z',
    status: 'active',
    timePerQuestionSeconds: 10,
    timeZone: 'Africa/Lagos',
    title: 'Redmi Warriors',
  };
}

// Exactly what list_quiz_events_v2 emits after migration 20261209220000 for an
// event that uses none of the new features.
const defaultRow = {
  ...baseEvent('22222222-2222-4222-8222-222222222222'),
  audioTitle: null,
  audioUrl: null,
  sponsorProductSlug: null,
  sponsorTagline: null,
  studyNotes: [],
  timerMode: 'per_question',
};

const featuredRow = {
  ...baseEvent('44444444-4444-4444-8444-444444444444'),
  audioTitle: 'REDMI jingle',
  audioUrl: 'https://cdn.test/jingle.mp3',
  sponsorProductSlug: 'redmi-note-17-pro-max-5g',
  sponsorTagline: 'Find your fit',
  studyNotes: ['120 Hz AMOLED display'],
  timerMode: 'total_time_only',
};

function mockList(events: unknown[]) {
  const builder = {
    eq: vi.fn(() => builder),
    maybeSingle: vi
      .fn()
      .mockResolvedValue({ data: { id: MERCHANT_ID }, error: null }),
    select: vi.fn(() => builder),
  };
  const data = {
    contractVersion: 2,
    entryMode: 'free',
    events,
    pagination: { hasMore: false, limit: 20, nextOffset: null, offset: 0 },
    serverNow: '2026-08-05T10:00:01.000Z',
  };
  const rpc = vi.fn((name: string) =>
    Promise.resolve(
      name === 'quiz_runtime_contract_version'
        ? { data: 2, error: null }
        : { data, error: null }
    )
  );
  vi.mocked(requireQuizUser).mockResolvedValue({
    authMethod: 'bearer',
    response: null,
    supabase: { from: vi.fn(() => builder), rpc },
    user: { id: 'user-1' },
  } as never);
}

async function fetchEventsResponse(features?: string) {
  const response = await getQuizEventsV2(
    new NextRequest(
      `https://shop.test/api/quiz/events?merchantId=${MERCHANT_ID}`,
      {
        headers: {
          'X-Baci-Quiz-Contract': '2',
          ...(features ? { [QUIZ_CLIENT_FEATURES_HEADER]: features } : {}),
        },
      }
    )
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    events: Record<string, unknown>[];
  };
  // Verify the wire payload still satisfies the current strict shared schema.
  expect(quizV2EventsResponseSchema.safeParse(body).success).toBe(true);
  return body.events;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetQuizV2RuntimeCheckForTests();
});

describe('v2 quiz events compatibility with pre-#4765 clients', () => {
  it('strips all post-#4765 keys (including non-default values) when client omits feature header', async () => {
    mockList([defaultRow, featuredRow]);
    const events = await fetchEventsResponse();
    expect(events).toHaveLength(2);
    for (const event of events) {
      for (const key of POST_4765_KEYS) {
        expect(event).not.toHaveProperty(key);
      }
      expect(event.maxAttempts).toBe(1);
    }
  });

  it('includes non-default new fields when client advertises sponsor-v2,timer-mode and still omits defaults', async () => {
    mockList([defaultRow, featuredRow]);
    const [plain, featured] = await fetchEventsResponse(
      'sponsor-v2,timer-mode'
    );
    for (const key of POST_4765_KEYS) {
      expect(plain).not.toHaveProperty(key);
    }
    expect(featured).toMatchObject({
      audioTitle: 'REDMI jingle',
      audioUrl: 'https://cdn.test/jingle.mp3',
      sponsorProductSlug: 'redmi-note-17-pro-max-5g',
      sponsorTagline: 'Find your fit',
      studyNotes: ['120 Hz AMOLED display'],
      timerMode: 'total_time_only',
    });
  });
});
