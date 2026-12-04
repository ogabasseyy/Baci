import 'server-only';

import { createClient } from '@supabase/supabase-js';
import { getSupabaseAnonKey, getSupabaseUrl } from '@/env';

export function createBuilderOnboardingClient() {
  // Keep the OTP session in this request so neither an existing browser
  // session nor a separate sign-in can authorize a new merchant enrollment.
  return createClient(getSupabaseUrl(), getSupabaseAnonKey(), {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
}
