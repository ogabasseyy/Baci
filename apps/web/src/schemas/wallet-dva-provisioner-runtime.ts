import { z } from 'zod';

export const WALLET_DVA_PROVISIONER_TLS_SERVER_NAME_PATTERN =
  /^db\.[a-z0-9]{20}\.supabase\.co$/;

export const walletDvaProvisionerRuntimeSchema = z.strictObject({
  database: z.strictObject({
    certificateAuthority: z.string().min(1).max(32768),
    host: z
      .string()
      .max(253)
      .regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/),
    login: z.literal('baci_wallet_dva_provisioner'),
    name: z
      .string()
      .min(1)
      .max(63)
      .regex(/^[a-z][a-z0-9_]*$/),
    password: z.string().min(1).max(4096),
    port: z.int().min(1).max(65535),
    tlsServerName: z
      .string()
      .regex(WALLET_DVA_PROVISIONER_TLS_SERVER_NAME_PATTERN)
      .optional(),
  }),
});

export type WalletDvaProvisionerRuntime = z.infer<
  typeof walletDvaProvisionerRuntimeSchema
>;

export function readWalletDvaProvisionerRuntime(
  env: Record<string, string | undefined> = process.env
): WalletDvaProvisionerRuntime | null {
  if (env.WALLET_DVA_PROVISIONER_ENABLED?.trim() !== 'true') return null;

  const tlsServerName =
    env.WALLET_DVA_PROVISIONER_DB_TLS_SERVER_NAME?.trim() || undefined;
  const rawPort = env.WALLET_DVA_PROVISIONER_DB_PORT?.trim();
  const certificateAuthority = env.WALLET_DVA_PROVISIONER_DB_CA?.replace(
    /\\r\\n/g,
    '\n'
  )
    .replace(/\\n/g, '\n')
    .trim();

  const parsed = walletDvaProvisionerRuntimeSchema.safeParse({
    database: {
      certificateAuthority,
      host: env.WALLET_DVA_PROVISIONER_DB_HOST?.trim(),
      login: 'baci_wallet_dva_provisioner',
      name: env.WALLET_DVA_PROVISIONER_DB_NAME?.trim(),
      password: env.WALLET_DVA_PROVISIONER_DB_PASSWORD,
      port: /^\d+$/.test(rawPort ?? '') ? Number(rawPort) : Number.NaN,
      ...(tlsServerName !== undefined ? { tlsServerName } : {}),
    },
  });

  if (!parsed.success) {
    const invalidFields = Array.from(
      new Set(
        parsed.error.issues
          .map((issue) => issue.path.map(String).join('.'))
          .filter((field) => field.length > 0)
      )
    );
    console.error('Wallet DVA writer runtime configuration invalid', {
      invalidFields,
    });
    return null;
  }

  return parsed.data;
}
