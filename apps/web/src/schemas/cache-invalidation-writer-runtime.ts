import { z } from 'zod';

export const CACHE_INVALIDATION_WRITER_TLS_SERVER_NAME_PATTERN =
  /^db\.[a-z0-9]{20}\.supabase\.co$/;

export const cacheInvalidationWriterRuntimeSchema = z.strictObject({
  database: z.strictObject({
    certificateAuthority: z.string().min(1).max(32768),
    host: z
      .string()
      .max(253)
      .regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/),
    login: z.literal('baci_cache_invalidation_provisioner'),
    name: z
      .string()
      .min(1)
      .max(63)
      .regex(/^[a-z][a-z0-9_]*$/),
    password: z.string().min(1).max(4096),
    port: z.int().min(1).max(65535),
    tlsServerName: z
      .string()
      .regex(CACHE_INVALIDATION_WRITER_TLS_SERVER_NAME_PATTERN)
      .optional(),
  }),
});

export type CacheInvalidationWriterRuntime = z.infer<
  typeof cacheInvalidationWriterRuntimeSchema
>;

export function readCacheInvalidationWriterRuntime(
  env: Record<string, string | undefined> = process.env
): CacheInvalidationWriterRuntime | null {
  if (env.CACHE_INVALIDATION_WRITER_ENABLED !== 'true') return null;

  const parsed = cacheInvalidationWriterRuntimeSchema.safeParse({
    database: {
      certificateAuthority: env.CACHE_INVALIDATION_WRITER_DB_CA,
      host: env.CACHE_INVALIDATION_WRITER_DB_HOST,
      login: 'baci_cache_invalidation_provisioner',
      name: env.CACHE_INVALIDATION_WRITER_DB_NAME,
      password: env.CACHE_INVALIDATION_WRITER_DB_PASSWORD,
      port: Number(env.CACHE_INVALIDATION_WRITER_DB_PORT),
      ...(env.CACHE_INVALIDATION_WRITER_DB_TLS_SERVER_NAME !== undefined
        ? { tlsServerName: env.CACHE_INVALIDATION_WRITER_DB_TLS_SERVER_NAME }
        : {}),
    },
  });

  return parsed.success ? parsed.data : null;
}
