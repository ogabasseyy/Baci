import type { Session } from '@supabase/supabase-js';
import { createLogger } from '../lib/logger';
import { supabase } from '../lib/supabase';
import { MerchantRowSchema } from '../lib/validation';
import {
  initTimeout,
  isInitTimeoutError,
  shouldInvalidateSessionOnGetUserError,
} from './auth-helpers';
import type { AuthStoreGet } from './auth-store.types';

const log = createLogger('AuthStore');

export async function resolveStartupMerchantId(
  configuredMerchantId: string | undefined,
  merchantSlug: string
): Promise<string | null> {
  const trimmedConfiguredId = configuredMerchantId?.trim();
  if (trimmedConfiguredId) {
    const parsedConfigured = MerchantRowSchema.safeParse({
      id: trimmedConfiguredId,
    });
    if (parsedConfigured.success) {
      return parsedConfigured.data.id;
    }
    log.warn(
      'Invalid configured merchant ID; falling back to merchants slug lookup'
    );
  }

  const { data: merchant, error: merchantError } = await initTimeout(
    supabase.from('merchants').select('id').eq('slug', merchantSlug).single(),
    'merchant lookup'
  );
  const merchantValidation = MerchantRowSchema.safeParse(merchant);
  return merchantError || !merchantValidation.success
    ? null
    : merchantValidation.data.id;
}

export async function resolveStartupSession(
  get: AuthStoreGet,
  initGen: number
): Promise<Session | null> {
  let initialSession: Session | null = null;
  let sessionError: unknown = null;
  try {
    const sessionResult = await initTimeout(
      supabase.auth.getSession(),
      'getSession'
    );
    initialSession = sessionResult.data.session;
    sessionError = sessionResult.error;
  } catch (sessionReadError) {
    if (!isInitTimeoutError(sessionReadError, 'getSession')) {
      throw sessionReadError;
    }

    log.warn(
      'getSession timed out during startup; continuing as guest until auth state changes.',
      sessionReadError
    );
  }
  if (get()._initGen !== initGen) return null;
  if (sessionError) throw sessionError;

  let session = initialSession;
  if (session) {
    const { error: userError } = await initTimeout(
      supabase.auth.getUser(),
      'getUser'
    );
    if (get()._initGen !== initGen) return null;
    if (userError && shouldInvalidateSessionOnGetUserError(userError)) {
      const {
        data: { session: refreshedSession },
        error: refreshError,
      } = await initTimeout(supabase.auth.refreshSession(), 'refreshSession');
      if (get()._initGen !== initGen) return null;
      if (refreshError || !refreshedSession) {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
        session = null;
      } else {
        session = refreshedSession;
      }
    }
  }

  return session;
}
