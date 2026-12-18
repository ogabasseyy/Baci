import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { supabase } from '../lib/supabase';
import type { AuthState } from './auth-store.types';
import {
  resolveStartupMerchantId,
  resolveStartupSession,
} from './auth-store-startup-resolvers';

jest.mock('../lib/supabase', () => ({
  supabase: {
    from: jest.fn(),
    auth: {
      getSession: jest.fn(),
      getUser: jest.fn(),
      refreshSession: jest.fn(),
      signOut: jest.fn(),
    },
  },
}));

jest.mock('../lib/logger', () => ({
  createLogger: () => ({
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  }),
}));

function makeGet(initGen: number) {
  return () => ({ _initGen: initGen }) as AuthState;
}

describe('auth-store-startup-resolvers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('resolveStartupMerchantId', () => {
    it('returns trimmed configured UUID without querying Supabase', async () => {
      const id = await resolveStartupMerchantId(
        '  11111111-1111-4111-8111-111111111111  ',
        'ogabassey'
      );

      expect(id).toBe('11111111-1111-4111-8111-111111111111');
      expect(supabase.from).not.toHaveBeenCalled();
    });

    it('falls back to merchants slug lookup when configured ID is malformed', async () => {
      (supabase.from as jest.Mock).mockReturnValue({
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            single: jest.fn<() => Promise<unknown>>().mockResolvedValue({
              data: { id: '22222222-2222-4222-8222-222222222222' },
              error: null,
            }),
          }),
        }),
      });

      const id = await resolveStartupMerchantId('bad-id', 'ogabassey');

      expect(supabase.from).toHaveBeenCalledWith('merchants');
      expect(id).toBe('22222222-2222-4222-8222-222222222222');
    });

    it('returns null when slug lookup fails', async () => {
      (supabase.from as jest.Mock).mockReturnValue({
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            single: jest.fn<() => Promise<unknown>>().mockResolvedValue({
              data: null,
              error: { message: 'Not found' },
            }),
          }),
        }),
      });

      await expect(
        resolveStartupMerchantId('', 'ogabassey')
      ).resolves.toBeNull();
    });
  });

  describe('resolveStartupSession', () => {
    it('returns null as guest when getSession times out', async () => {
      (
        supabase.auth.getSession as jest.Mock<() => Promise<unknown>>
      ).mockRejectedValueOnce(
        new Error('Timeout: getSession took longer than 10000ms')
      );

      await expect(resolveStartupSession(makeGet(1), 1)).resolves.toBeNull();
    });

    it('signs out locally and returns null when JWT is invalid and refresh fails', async () => {
      const expiredSession = {
        user: { id: 'u-1' },
        access_token: 'expired',
      };
      (
        supabase.auth.getSession as jest.Mock<() => Promise<unknown>>
      ).mockResolvedValueOnce({
        data: { session: expiredSession },
        error: null,
      });
      (
        supabase.auth.getUser as jest.Mock<() => Promise<unknown>>
      ).mockResolvedValueOnce({
        data: { user: null },
        error: { message: 'JWT expired', status: 401, code: 'bad_jwt' },
      });
      (
        supabase.auth.refreshSession as jest.Mock<() => Promise<unknown>>
      ).mockResolvedValueOnce({
        data: { session: null },
        error: { message: 'Refresh failed' },
      });
      (
        supabase.auth.signOut as jest.Mock<() => Promise<unknown>>
      ).mockResolvedValueOnce({ error: null });

      await expect(resolveStartupSession(makeGet(1), 1)).resolves.toBeNull();
      expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    });

    it('returns null immediately when generation is cancelled mid-flight', async () => {
      let currentGen = 1;
      (
        supabase.auth.getSession as jest.Mock<() => Promise<unknown>>
      ).mockImplementationOnce(async () => {
        currentGen = 2;
        return {
          data: { session: { user: { id: 'u-1' }, access_token: 'tok' } },
          error: null,
        };
      });

      await expect(
        resolveStartupSession(() => ({ _initGen: currentGen }) as AuthState, 1)
      ).resolves.toBeNull();
      expect(supabase.auth.getUser).not.toHaveBeenCalled();
    });
  });
});
