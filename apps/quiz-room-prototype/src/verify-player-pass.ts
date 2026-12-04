import { type QuizMode, QuizRoomError } from './contracts';
import { base64UrlDecodeString, verifyHmacSha256Base64Url } from './crypto';

export interface PlayerPass {
  eventId: string;
  merchantId: string;
  userId: string;
  customerId: string;
  deviceHash: string;
  emailHash: string;
  emailIdentityRevision?: number;
  deviceBinding: string;
  roomId: string;
  roomIndex: number;
  leaderboardUsername: string;
  mode: QuizMode;
  issuedAtMs: number;
  expiresAtMs: number;
}
const ALLOWED_ORIGIN_CLOCK_SKEW_MS = 30_000;

export async function verifyPlayerPass(
  token: string | null,
  secret: string,
  nowMs: number
) {
  const [prefix, payload, sig, ...rest] = (token ?? '').split('.');
  const invalid = () =>
    new QuizRoomError('QUIZ_PASS_INVALID', 'Invalid quiz player pass', 401);
  if (
    prefix !== 'bqp1' ||
    !payload ||
    !sig ||
    rest.length ||
    !(await verifyHmacSha256Base64Url(`${prefix}.${payload}`, sig, secret))
  )
    throw invalid();
  let pass: PlayerPass;
  try {
    pass = JSON.parse(base64UrlDecodeString(payload));
  } catch {
    throw invalid();
  }
  if (
    !pass ||
    !Number.isSafeInteger(pass.issuedAtMs) ||
    !Number.isSafeInteger(pass.expiresAtMs) ||
    nowMs + ALLOWED_ORIGIN_CLOCK_SKEW_MS < pass.issuedAtMs ||
    pass.expiresAtMs <= pass.issuedAtMs ||
    nowMs >= pass.expiresAtMs ||
    pass.expiresAtMs - pass.issuedAtMs > 7 * 86400000 ||
    pass.mode !== 'live' ||
    typeof pass.leaderboardUsername !== 'string' ||
    !pass.leaderboardUsername.trim() ||
    !Number.isSafeInteger(pass.roomIndex) ||
    pass.roomIndex < 0 ||
    !pass.deviceHash ||
    !pass.merchantId ||
    !pass.eventId ||
    !pass.roomId ||
    !pass.userId ||
    !pass.deviceBinding ||
    !pass.emailHash ||
    (pass.emailIdentityRevision !== undefined &&
      (!Number.isSafeInteger(pass.emailIdentityRevision) ||
        pass.emailIdentityRevision < 0)) ||
    !pass.customerId
  )
    throw invalid();
  return pass;
}
