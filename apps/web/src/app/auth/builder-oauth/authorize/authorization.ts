import 'server-only';
import type { createClient } from '@/lib/supabase/server';

export const SITE_ORIGIN = 'https://usebaci.com';
export const AUTHORIZATION_PATH = '/auth/builder-oauth/authorize';
export const BUILDER_CALLBACK =
  'https://builder-auth.usebaci.com/upstream/callback';
export type BuilderCallback = `${typeof BUILDER_CALLBACK}${string}`;
export type BuilderOAuth = Awaited<
  ReturnType<typeof createClient>
>['auth']['oauth'];
