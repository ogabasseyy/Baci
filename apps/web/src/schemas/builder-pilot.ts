import { z } from 'zod';

const bytes32 = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/)
  .refine((value) => {
    const bytes = Buffer.from(value, 'base64url');
    return bytes.length === 32 && bytes.toString('base64url') === value;
  });
const privateKey = z.strictObject({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: bytes32,
  y: bytes32,
  d: bytes32,
  alg: z.literal('ES256'),
  kid: z.string().min(1).max(100),
});
export const pilotEnrollmentSchema = z.strictObject({
  enrollmentId: z.uuid(),
  notBefore: z
    .number()
    .int()
    .positive()
    .refine((value) => value <= Date.now()),
  email: z
    .email()
    .max(254)
    .refine((email) => email === email.toLowerCase()),
  businessName: z.string().trim().min(2).max(200),
  requestedSlug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
});
export type PilotEnrollment = z.infer<typeof pilotEnrollmentSchema>;

export const builderPilotSchema = z.strictObject({
  databaseUrl: z.string().min(1).max(4096),
  pilot: z.strictObject({ actorUserId: z.uuid(), merchantId: z.uuid() }),
  onboarding: pilotEnrollmentSchema.extend({ key: bytes32 }).optional(),
  clientId: z.literal('baci-chatgpt-builder-v1'),
  callback: z.string().url(),
  cookieKeys: z.array(z.string().min(32).max(256)).min(1).max(3),
  signingKeys: z.array(privateKey).min(1).max(3),
  vault: z.strictObject({
    activeKeyId: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
    keys: z.record(z.string().regex(/^[A-Za-z0-9_-]{1,40}$/), bytes32),
  }),
  upstream: z.strictObject({
    issuer: z.string().url(),
    clientId: z.string().min(1).max(256),
    clientSecret: z.string().min(16).max(1024),
  }),
  supabase: z.strictObject({
    url: z.string().url(),
    anonKey: z.string().min(1).max(8192),
  }),
  // Claims require 55 minutes of connection life; allow auth handoff time.
  connectionTtlSeconds: z.number().int().min(3600).max(2592000),
});
