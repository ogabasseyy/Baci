import 'server-only';

import { createHmac, timingSafeEqual } from 'node:crypto';

import { cookies } from 'next/headers';
import {
  parseBuilderOnboardingKey,
  signBuilderOnboardingReceipt,
  verifyBuilderOnboardingIntent,
} from '@/lib/builder-connector/onboarding-proof';
import {
  builderOnboardingConfigSchema,
  upstreamAuthorizationId,
} from '@/schemas/builder-upstream-oauth';
import {
  AUTHORIZATION_PATH,
  BUILDER_CALLBACK,
  parseBuilderCallback,
  readDedicatedBuilderConsent,
  SITE_ORIGIN,
} from './authorize/authorization';
import type { createBuilderOnboardingClient } from './onboarding-session';

const intentCookie = '__Host-baci-builder-pilot-intent';
const cookieOptions = {
  path: '/',
  secure: true,
  httpOnly: true,
  sameSite: 'lax',
} as const;

export const ONBOARDING_PATH = '/auth/builder-oauth/start';

type Intent = ReturnType<typeof verifyBuilderOnboardingIntent>;
type ApprovedFlow = {
  intent: Intent;
  email: string;
  token: string;
  upstreamClientId: string;
};

function getConfig() {
  const config = builderOnboardingConfigSchema.safeParse({
    clientId: process.env.BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID,
    email: process.env.BACI_BUILDER_ONBOARDING_EMAIL?.trim().toLowerCase(),
    key: process.env.BACI_BUILDER_ONBOARDING_KEY,
  });
  return config.success ? config.data : null;
}

function isDedicatedAuthorization(intent: Intent, clientId: string) {
  const url = new URL(intent.authorizationUrl);
  const upstream = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
  const params = url.searchParams;
  const required = {
    client_id: clientId,
    code_challenge_method: 'S256',
    prompt: 'consent',
    redirect_uri: BUILDER_CALLBACK,
    response_type: 'code',
    scope: 'openid',
    state: intent.state,
  };
  return (
    intent.clientId === 'baci-chatgpt-builder-v1' &&
    url.origin === upstream.origin &&
    url.pathname === '/auth/v1/oauth/authorize' &&
    !url.username &&
    !url.password &&
    !url.hash &&
    params.size === Object.keys(required).length + 2 &&
    Object.entries(required).every(
      ([name, value]) => params.get(name) === value
    ) &&
    /^[A-Za-z0-9_-]{43}$/.test(params.get('code_challenge') ?? '') &&
    /^[A-Za-z0-9_-]{43}$/.test(params.get('nonce') ?? '')
  );
}

export function readIntent(token: unknown): ApprovedFlow | null {
  const config = getConfig();
  if (!config || typeof token !== 'string' || token.length > 4096) return null;
  try {
    const intent = verifyBuilderOnboardingIntent(token, config.key);
    if (!isDedicatedAuthorization(intent, config.clientId)) return null;
    return {
      intent,
      email: config.email,
      token,
      upstreamClientId: config.clientId,
    };
  } catch {
    return null;
  }
}

function signApproval(flow: ApprovedFlow, key: string) {
  return createHmac('sha256', parseBuilderOnboardingKey(key))
    .update('baci.builder.onboarding.approval.v1')
    .update('\0')
    .update(flow.email)
    .update('\0')
    .update(flow.token)
    .digest('base64url');
}

export async function readApprovedIntent() {
  const config = getConfig();
  const cookie = (await cookies()).get(intentCookie)?.value;
  if (!config || !cookie) return null;
  const [payload, signature, seal, extra] = cookie.split('.');
  if (!payload || !signature || !seal || extra !== undefined) return null;
  const flow = readIntent(`${payload}.${signature}`);
  if (!flow || !/^[A-Za-z0-9_-]{43}$/.test(seal)) return null;
  const approved = timingSafeEqual(
    Buffer.from(signApproval(flow, config.key)),
    Buffer.from(seal)
  );
  return approved ? flow : null;
}

export async function saveApprovedIntent(flow: ApprovedFlow) {
  const config = getConfig();
  if (!config) throw new Error('Onboarding unavailable');
  const cookieStore = await cookies();
  cookieStore.set(
    intentCookie,
    `${flow.token}.${signApproval(flow, config.key)}`,
    {
      ...cookieOptions,
      expires: new Date(flow.intent.expiresAt),
    }
  );
}

async function startDedicatedAuthorization(flow: ApprovedFlow) {
  try {
    const response = await fetch(flow.intent.authorizationUrl, {
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    const location = response.headers.get('location');
    if (response.status !== 302 || !location) return null;
    const target = new URL(location);
    if (
      target.origin !== SITE_ORIGIN ||
      target.pathname !== AUTHORIZATION_PATH ||
      target.hash ||
      target.username ||
      target.password ||
      target.searchParams.size !== 1
    )
      return null;
    const id = upstreamAuthorizationId.safeParse(
      target.searchParams.get('authorization_id')
    );
    return id.success ? id.data : null;
  } catch {
    return null;
  }
}

export function buildBuilderEmailVerification(email: string, input: string) {
  const code = input.trim();
  if (/^\d{6}$/.test(code))
    return { email, token: code, type: 'email' } as const;
  if (code.length > 2048) return null;
  try {
    const url = new URL(code);
    if (url.username || url.password || url.hash) return null;
    const supabase = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
    const parameter =
      url.origin === supabase.origin && url.pathname === '/auth/v1/verify'
        ? 'token'
        : url.origin === SITE_ORIGIN && url.pathname === '/auth/confirm'
          ? 'token_hash'
          : null;
    if (!parameter) return null;
    const tokenHash = url.searchParams.get(parameter);
    const type = url.searchParams.get('type');
    if (
      !tokenHash ||
      !/^[a-f0-9]{56,128}$/.test(tokenHash) ||
      url.searchParams.getAll(parameter).length !== 1 ||
      url.searchParams.getAll('type').length !== 1 ||
      (type !== 'signup' && type !== 'magiclink' && type !== 'email')
    )
      return null;
    return { token_hash: tokenHash, type } as const;
  } catch {
    return null;
  }
}

export async function authorizeVerifiedOnboarding(
  flow: ApprovedFlow,
  supabase: ReturnType<typeof createBuilderOnboardingClient>,
  subject: string
) {
  if (!readIntent(flow.token)) return null;
  const authorizationId = await startDedicatedAuthorization(flow);
  if (!authorizationId) return null;

  const oauth = supabase.auth.oauth;
  const consent = await readDedicatedBuilderConsent(
    oauth,
    authorizationId,
    subject,
    flow.upstreamClientId
  );
  if (!consent) return null;
  let destination: ReturnType<typeof parseBuilderCallback>;
  if (consent.kind === 'pending') {
    const { data, error } = await oauth.approveAuthorization(authorizationId, {
      skipBrowserRedirect: true,
    });
    if (error) return null;
    destination = parseBuilderCallback(data?.redirect_url, 'approve');
  } else {
    destination = consent.destination;
  }
  if (
    !destination ||
    new URL(destination).searchParams.get('state') !== flow.intent.state
  )
    return null;
  return (await submitOnboardingReceipt(flow, subject)) ? destination : null;
}

async function submitOnboardingReceipt(flow: ApprovedFlow, subject: string) {
  const config = getConfig();
  if (!config || !readIntent(flow.token)) return false;
  try {
    const receipt = signBuilderOnboardingReceipt(
      {
        state: flow.intent.state,
        subject,
        email: flow.email,
        clientId: flow.intent.clientId,
        enrollmentId: flow.intent.enrollmentId,
        notBefore: flow.intent.notBefore,
      },
      config.key
    );
    const response = await fetch(
      new URL('/onboarding/receipt', BUILDER_CALLBACK),
      {
        method: 'POST',
        body: JSON.stringify({ receipt }),
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      }
    );
    return response.status === 204;
  } catch {
    return false;
  }
}

export async function clearOnboardingFlow() {
  const cookieStore = await cookies();
  cookieStore.set(intentCookie, '', { ...cookieOptions, maxAge: 0 });
}
