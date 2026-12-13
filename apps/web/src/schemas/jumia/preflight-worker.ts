import { Buffer } from 'node:buffer';
import { z } from 'zod';
import { advanceSellerSkuLookup } from '@/lib/jumia/advance-seller-sku-lookup';
import { jumiaPreflightCursorSchema } from './preflight-cursor';

const environment = z.enum(['staging', 'production']);
const PAGE_CAP = 32;
const MAX_GRANT_REVISION = '9223372036854775807';
const id = z.guid();
const utcTimestamp = z.iso
  .datetime({ offset: true })
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?\+00:00$/);

function exactText(bytes: number) {
  return z
    .string()
    .max(bytes)
    .refine(
      (value) =>
        value.trim().length > 0 &&
        !value.includes('\0') &&
        Buffer.byteLength(value) <= bytes &&
        Buffer.from(value).toString() === value
    );
}

const checkpoint = z
  .strictObject({
    scope: z
      .strictObject({
        bindingId: id,
        shopId: exactText(2048),
        sellerSku: exactText(512),
      })
      .readonly(),
    pageCap: z.literal(PAGE_CAP),
    successfulPages: z.int().min(0).lt(PAGE_CAP),
    expectedCursor: jumiaPreflightCursorSchema.nullable(),
    tokenHistory: z
      .array(jumiaPreflightCursorSchema)
      .max(PAGE_CAP - 1)
      .readonly(),
  })
  .refine(
    (value) =>
      advanceSellerSkuLookup({
        kind: 'defer',
        scope: value.scope,
        checkpoint: value,
      }).status === 'pending'
  )
  .readonly();
const claimSchema = z
  .strictObject({
    merchantId: id,
    integrationId: id,
    authorizationId: id,
    batchId: id,
    itemId: id,
    environment,
    businessClientCode: exactText(2048),
    claimToken: id,
    generation: z.int().positive(),
    deadline: utcTimestamp,
    checkpoint,
  })
  .readonly();
const claimScopeSchema = z
  .strictObject({
    epochId: id.regex(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/),
    grantRevision: z
      .string()
      .regex(/^[1-9][0-9]{0,18}$/)
      .refine((value) => value.length < 19 || value <= MAX_GRANT_REVISION),
    tokenExpiresAt: utcTimestamp.refine((value) => !value.startsWith('0000')),
  })
  .readonly();
const transitionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('continue'),
    nextCursor: jumiaPreflightCursorSchema,
  }),
  z.strictObject({
    kind: z.enum(['retry', 'defer']),
    delaySeconds: z.int().min(1).max(86400),
  }),
  z.strictObject({ kind: z.enum(['absent', 'collision', 'blocked', 'reset']) }),
]);

export const jumiaPreflightWorkerSchemas = {
  environment,
  claimSchema,
  claimScopeSchema,
  transitionSchema,
};
