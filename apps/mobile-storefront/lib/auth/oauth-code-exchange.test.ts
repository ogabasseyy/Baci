import type { Session, User } from '@supabase/supabase-js';

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      exchangeCodeForSession: jest.fn(),
      getSession: jest.fn(),
    },
  },
}));

import { supabase } from '@/lib/supabase';
import {
  exchangeOAuthCodeSingleFlight,
  resetOAuthCodeExchangeForTest,
} from './oauth-code-exchange';

const mockUser = { id: 'user-1', email: 'shopper@example.com' } as User;
const mockSession = {
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  user: mockUser,
} as Session;

describe('exchangeOAuthCodeSingleFlight', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetOAuthCodeExchangeForTest();
  });

  it('deduplicates concurrent exchanges for the same PKCE code', async () => {
    let resolveExchange!: (value: {
      data: { session: Session; user: User };
      error: null;
    }) => void;
    (supabase.auth.exchangeCodeForSession as jest.Mock).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveExchange = resolve;
        })
    );

    const first = exchangeOAuthCodeSingleFlight('pkce-code-1');
    const second = exchangeOAuthCodeSingleFlight('pkce-code-1');

    resolveExchange({
      data: { session: mockSession, user: mockUser },
      error: null,
    });

    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(supabase.auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
    expect(supabase.auth.exchangeCodeForSession).toHaveBeenCalledWith(
      'pkce-code-1'
    );
    expect(firstResult).toEqual({
      data: { session: mockSession, user: mockUser },
      error: null,
      joinedExisting: false,
    });
    expect(secondResult).toEqual({
      data: { session: mockSession, user: mockUser },
      error: null,
      joinedExisting: true,
    });
  });

  it('reuses the established session for a rapid follow-up callback with the same code', async () => {
    (supabase.auth.exchangeCodeForSession as jest.Mock).mockResolvedValueOnce({
      data: { session: mockSession, user: mockUser },
      error: null,
    });
    (supabase.auth.getSession as jest.Mock).mockResolvedValueOnce({
      data: { session: mockSession },
      error: null,
    });

    const first = await exchangeOAuthCodeSingleFlight('pkce-code-2');
    const second = await exchangeOAuthCodeSingleFlight('pkce-code-2');

    expect(supabase.auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
    expect(supabase.auth.getSession).toHaveBeenCalledTimes(1);
    expect(first.joinedExisting).toBe(false);
    expect(second).toEqual({
      data: { session: mockSession, user: mockUser },
      error: null,
      joinedExisting: true,
    });
  });

  it('does not cache failed exchanges so retries can run', async () => {
    (supabase.auth.exchangeCodeForSession as jest.Mock)
      .mockResolvedValueOnce({
        data: { session: null, user: null },
        error: { code: 'invalid_grant', message: 'Network hiccup' },
      })
      .mockResolvedValueOnce({
        data: { session: mockSession, user: mockUser },
        error: null,
      });

    const failed = await exchangeOAuthCodeSingleFlight('pkce-code-3');
    expect(failed.error).toEqual({
      code: 'invalid_grant',
      message: 'Network hiccup',
    });

    const retried = await exchangeOAuthCodeSingleFlight('pkce-code-3');
    expect(supabase.auth.exchangeCodeForSession).toHaveBeenCalledTimes(2);
    expect(retried.error).toBeNull();
    expect(retried.data.user).toEqual(mockUser);
  });
});
