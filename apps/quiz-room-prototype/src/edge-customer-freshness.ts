import { QuizRoomError } from './contracts';
import { sha256Hex } from './crypto';

const FRESH_CUSTOMER_TIMEOUT_MS = 2_500;
const QUIZ_MINIMUM_AGE_YEARS = 18;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isAdultDateOfBirth(dob: unknown, nowMs: number): boolean {
  if (typeof dob !== 'string') return false;
  const match = ISO_DATE_RE.exec(dob.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return false;
  }
  const now = new Date(nowMs);
  let age = now.getUTCFullYear() - year;
  const monthDiff = now.getUTCMonth() + 1 - month;
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < day)) {
    age -= 1;
  }
  return age >= QUIZ_MINIMUM_AGE_YEARS;
}

export async function hashNormalizedQuizEmailEdge(
  email: string | null | undefined
): Promise<string | undefined> {
  const trimmed = (email ?? '').trim().toLowerCase();
  if (!trimmed) return undefined;
  const parts = trimmed.split('@');
  if (parts.length !== 2) return undefined;
  let local = parts[0] ?? '';
  let domain = parts[1] ?? '';
  if (!local || !domain) return undefined;
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') {
    local = (local.split('+')[0] ?? '').replaceAll('.', '');
  }
  return local ? await sha256Hex(`${local}@${domain}`) : undefined;
}

/**
 * Verifies the caller's active merchant customer row directly via Supabase
 * PostgREST under the caller's own JWT (RLS-scoped), mirroring
 * `check_in_quiz_event_v2`'s `deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1`.
 */
export async function verifyFreshMerchantCustomer(
  authorizationHeader: string | null | undefined,
  options: {
    supabaseUrl: string;
    supabaseAnonKey?: string;
    expectedUserId: string;
    merchantId: string;
    expectedCustomerId: string;
    nowMs?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<{ customerId: string; email: string | null; username: string }> {
  const anonKey = options.supabaseAnonKey?.trim();
  if (!anonKey || !authorizationHeader) {
    throw new QuizRoomError(
      'QUIZ_AUTH_UNAVAILABLE',
      'Fresh customer verification is not configured on edge',
      503
    );
  }
  const base = options.supabaseUrl.replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const url =
    `${base}/rest/v1/customers?select=id,email,date_of_birth,username` +
    `&user_id=eq.${encodeURIComponent(options.expectedUserId)}` +
    `&merchant_id=eq.${encodeURIComponent(options.merchantId)}` +
    '&deleted_at=is.null&order=created_at.desc,id.desc&limit=1';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FRESH_CUSTOMER_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: authorizationHeader,
        apikey: anonKey,
      },
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) {
      throw new QuizRoomError(
        'QUIZ_SESSION_REVOKED',
        'Session has been revoked or signed out',
        401
      );
    }
    if (!res.ok) {
      throw new QuizRoomError(
        'QUIZ_AUTH_UNAVAILABLE',
        'Could not verify active merchant customer profile',
        503
      );
    }
    const rows = (await res.json().catch(() => null)) as Array<{
      id?: unknown;
      email?: unknown;
      date_of_birth?: unknown;
      username?: unknown;
    }> | null;
    if (!Array.isArray(rows)) {
      throw new QuizRoomError(
        'QUIZ_AUTH_UNAVAILABLE',
        'Customer profile endpoint returned an invalid response',
        503
      );
    }
    const active = rows[0];
    if (!active || active.id !== options.expectedCustomerId) {
      throw new QuizRoomError(
        'QUIZ_PLAYER_PASS_EXPIRED',
        'Player pass customer is out of date; please refresh via origin',
        401
      );
    }
    if (
      !isAdultDateOfBirth(active.date_of_birth, options.nowMs ?? Date.now())
    ) {
      throw new QuizRoomError(
        'QUIZ_PLAYER_PASS_EXPIRED',
        'Player pass age eligibility must be revalidated via origin',
        401
      );
    }
    const username =
      typeof active.username === 'string' ? active.username.trim() : '';
    if (!username) {
      throw new QuizRoomError(
        'QUIZ_PLAYER_PASS_EXPIRED',
        'Player pass username is missing or cleared; please refresh via origin',
        401
      );
    }
    const email =
      typeof active.email === 'string' && active.email.trim().length > 0
        ? active.email
        : null;
    return { customerId: options.expectedCustomerId, email, username };
  } catch (error) {
    if (error instanceof QuizRoomError) throw error;
    throw new QuizRoomError(
      'QUIZ_AUTH_UNAVAILABLE',
      'Customer profile verification timed out',
      503
    );
  } finally {
    clearTimeout(timer);
  }
}
