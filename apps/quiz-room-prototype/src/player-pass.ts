import { z } from 'zod';
import { QuizRoomError } from './contracts';
import {
  base64UrlDecodeString,
  base64UrlEncodeJson,
  hmacSha256Base64Url,
  verifyHmacSha256Base64Url,
} from './crypto';

const PASS_PREFIX = 'bqp1';

const playerPassPayloadSchema = z.object({
  userId: z.string().trim().min(1).max(128),
  customerId: z.string().trim().min(1).max(128),
  merchantId: z.string().trim().uuid(),
  leaderboardUsername: z.string().trim().min(1).max(128),
  normalizedEmailHash: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{64}$/i)
    .optional(),
  ageVerified: z.literal(true),
  issuedAtMs: z.number().finite().positive(),
  expiresAtMs: z.number().finite().positive(),
});

export type QuizPlayerPassPayload = z.infer<typeof playerPassPayloadSchema>;

export async function signQuizPlayerPass(
  payload: QuizPlayerPassPayload,
  secret: string
): Promise<string> {
  const parsed = playerPassPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    throw new QuizRoomError(
      'QUIZ_PLAYER_PASS_INVALID',
      'Invalid quiz player pass payload',
      400
    );
  }
  const encoded = base64UrlEncodeJson(parsed.data);
  const signingInput = `${PASS_PREFIX}.${encoded}`;
  const sig = await hmacSha256Base64Url(signingInput, secret);
  return `${signingInput}.${sig}`;
}

export async function verifyQuizPlayerPass(
  token: string | null | undefined,
  options: {
    secret: string;
    expectedUserId: string;
    nowMs?: number;
  }
): Promise<QuizPlayerPassPayload> {
  const trimmed = token?.trim() ?? '';
  const parts = trimmed.split('.');
  if (
    parts.length !== 3 ||
    parts[0] !== PASS_PREFIX ||
    !parts[1] ||
    !parts[2]
  ) {
    throw new QuizRoomError(
      'QUIZ_PLAYER_PASS_INVALID',
      'Malformed quiz player pass',
      401
    );
  }
  const valid = await verifyHmacSha256Base64Url(
    `${parts[0]}.${parts[1]}`,
    parts[2],
    options.secret
  );
  if (!valid) {
    throw new QuizRoomError(
      'QUIZ_PLAYER_PASS_INVALID',
      'Invalid quiz player pass signature',
      401
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(base64UrlDecodeString(parts[1]));
  } catch {
    throw new QuizRoomError(
      'QUIZ_PLAYER_PASS_INVALID',
      'Malformed quiz player pass JSON',
      401
    );
  }
  const parsed = playerPassPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    throw new QuizRoomError(
      'QUIZ_PLAYER_PASS_INVALID',
      'Invalid quiz player pass claims',
      401
    );
  }
  const nowMs = options.nowMs ?? Date.now();
  if (nowMs >= parsed.data.expiresAtMs) {
    throw new QuizRoomError(
      'QUIZ_PLAYER_PASS_EXPIRED',
      'Quiz player pass has expired',
      401
    );
  }
  if (parsed.data.userId !== options.expectedUserId) {
    throw new QuizRoomError(
      'QUIZ_PLAYER_PASS_MISMATCH',
      'Quiz player pass does not match caller',
      403
    );
  }
  return parsed.data;
}
