import { z } from 'zod';

export const workerHexDigestSchema = z.string().regex(/^[a-f0-9]{64}$/);

const cspAllowlistShape = z.strictObject({
  scriptOrigins: z.array(z.string()),
  connectOrigins: z.array(z.string()),
  imgOrigins: z.array(z.string()),
});

export const verifiedWorkerReleaseSchema = z.strictObject({
  buildDigest: workerHexDigestSchema,
  sourceDigest: workerHexDigestSchema,
  workerCode: z.string().min(1),
  clientCode: z.string().min(1),
  cssCode: z.string(),
  assets: z.strictObject({
    clientAssetPath: z
      .string()
      .regex(/^\/_baci\/assets\/client\.[a-f0-9]{12}\.js$/),
    cssAssetPath: z
      .string()
      .regex(/^\/_baci\/assets\/styles\.[a-f0-9]{12}\.css$/),
  }),
  metrics: z.strictObject({
    workerRawBytes: z.number().int().nonnegative(),
    workerGzipBytes: z.number().int().nonnegative(),
    clientRawBytes: z.number().int().nonnegative(),
    clientGzipBytes: z.number().int().nonnegative(),
    cssRawBytes: z.number().int().nonnegative(),
    cssGzipBytes: z.number().int().nonnegative(),
  }),
  bindings: z.tuple([]).readonly(),
  cspGovernance: z.strictObject({
    allowlist: cspAllowlistShape,
    vettedOrigins: z.array(z.string()),
    unvettedOrigins: z.array(z.string()).max(0),
    unvettedByDirective: cspAllowlistShape,
  }),
});

export type VerifiedWorkerRelease = z.infer<typeof verifiedWorkerReleaseSchema>;
