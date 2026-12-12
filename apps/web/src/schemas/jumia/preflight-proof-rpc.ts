import { Buffer } from 'node:buffer';
import { z } from 'zod';

const environment = z.enum(['production', 'staging']);
const uuid = z
  .string()
  .length(36)
  .regex(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
const digest = z
  .string()
  .length(64)
  .regex(/^[a-f0-9]{64}$/);
const identity = z
  .string()
  .max(256)
  .refine(
    (value) =>
      value.trim().length > 0 &&
      !value.includes('\0') &&
      Buffer.byteLength(value) <= 256 &&
      Buffer.from(value).toString() === value
  );
const origins = {
  production: 'https://vendor-api.jumia.com',
  staging: 'https://vendor-api-staging.jumia.com',
} as const;
const candidate = z
  .strictObject({
    batchId: uuid,
    integrationId: uuid,
    merchantId: uuid,
    authorizationId: uuid,
    epochId: uuid,
    environment,
    origin: z.enum([origins.production, origins.staging]),
    shopId: identity,
    businessClientCode: identity,
    countryCode: z.literal('NG'),
    requestFingerprint: digest,
    sourceDigest: digest,
  })
  .refine((value) => origins[value.environment] === value.origin)
  .readonly();

export const jumiaPreflightProofRpcSchemas = {
  candidate,
  environment,
  uuid,
  target: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('enrollment'), integrationId: uuid }),
    z.strictObject({ kind: z.literal('accepted-proof'), batchId: uuid }),
  ]),
  receipt: z.strictObject({ receiptId: uuid, batchId: uuid, environment }),
};
