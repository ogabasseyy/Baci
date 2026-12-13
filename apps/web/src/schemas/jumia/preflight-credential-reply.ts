import { z } from 'zod';
import { jumiaPreflightProofRpcSchemas } from './preflight-proof-rpc';
import { jumiaPreflightWorkerSchemas } from './preflight-worker';

const { tokenExpiresAt: utcTimestamp } =
  jumiaPreflightWorkerSchemas.claimScopeSchema.unwrap().shape;

// Mirrors the protected reader projection, not the fields inside the envelope.
export const jumiaPreflightCredentialReplySchema = z
  .strictObject({
    credentialCiphertext: z
      .string()
      .min(32)
      .max(32_768)
      .refine(
        (value) => value.length % 4 !== 1 && !/[^A-Za-z0-9_-]/.test(value)
      ),
    merchantId: jumiaPreflightProofRpcSchemas.uuid,
    clientKeyHash: z
      .string()
      .length(64)
      .regex(/^[a-f0-9]{64}$/),
    tokenExpiresAt: utcTimestamp,
    scopeExpiresAt: utcTimestamp,
  })
  .readonly();
