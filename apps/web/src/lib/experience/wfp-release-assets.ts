import { createHash } from 'node:crypto';
import type { VerifiedWorkerRelease } from './verify-worker-release';

const SAFE_DECLARED_ASSET_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/svg+xml',
  'font/woff2',
  'font/woff',
  'text/css',
]);

function assertSafeDeclaredSvgBytes(bytes: Uint8Array): void {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (
    !/<svg[\s>]/i.test(text) ||
    /<\s*(?:script|foreignobject)\b/i.test(text) ||
    /\bon[a-z]+\s*=/i.test(text) ||
    /javascript\s*:/i.test(text)
  ) {
    throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
  }
}

export interface ValidatedDeclaredAsset {
  assetId: string;
  bytes: Uint8Array;
  baseMime: string;
}

export interface WfpWorkerUploadMetadata {
  readonly main_module: 'worker.mjs';
  readonly compatibility_date: '2026-07-29';
  readonly compatibility_flags: readonly [];
  readonly bindings: readonly [];
  readonly limits: {
    readonly cpu_ms: 50;
    readonly subrequests: 8;
  };
  readonly tags: readonly string[];
}

export function buildZeroBindingWfpMetadata(
  merchantId: string,
  buildDigest: string
): WfpWorkerUploadMetadata {
  const metadata: WfpWorkerUploadMetadata = Object.freeze({
    main_module: 'worker.mjs',
    compatibility_date: '2026-07-29',
    compatibility_flags: Object.freeze([] as const),
    bindings: Object.freeze([] as const),
    limits: Object.freeze({ cpu_ms: 50, subrequests: 8 }),
    tags: Object.freeze([
      `merchant:${merchantId.toLowerCase()}`,
      `digest:${buildDigest.toLowerCase().slice(0, 16)}`,
    ]),
  });

  if (
    !Array.isArray(metadata.bindings) ||
    metadata.bindings.length !== 0 ||
    'keep_bindings' in metadata ||
    metadata.compatibility_flags.length !== 0
  ) {
    throw new Error('WFP_NON_ZERO_BINDINGS_FORBIDDEN');
  }
  return metadata;
}

export function validateDeclaredReleaseAssets(
  declaredAssets:
    | readonly {
        assetId: string;
        bytes: Uint8Array;
        contentType: string;
      }[]
    | undefined,
  expectedAssetHashes: Readonly<Record<string, string>>
): ValidatedDeclaredAsset[] {
  const validated: ValidatedDeclaredAsset[] = [];
  const seenAssetIds = new Set<string>();
  for (const item of declaredAssets ?? []) {
    if (
      !/^[a-z0-9-]{1,80}$/.test(item.assetId) ||
      seenAssetIds.has(item.assetId)
    ) {
      throw new Error('WFP_INVALID_ASSET_ID');
    }
    seenAssetIds.add(item.assetId);
    const baseMime = item.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!SAFE_DECLARED_ASSET_MIMES.has(baseMime)) {
      throw new Error('WFP_UNSAFE_ASSET_CONTENT_TYPE');
    }
    if (baseMime === 'image/svg+xml') {
      assertSafeDeclaredSvgBytes(item.bytes);
    }
    const actualSha = createHash('sha256').update(item.bytes).digest('hex');
    if (expectedAssetHashes[item.assetId] !== actualSha) {
      throw new Error('WFP_ASSET_DIGEST_MISMATCH');
    }
    validated.push({ assetId: item.assetId, bytes: item.bytes, baseMime });
  }
  if (Object.keys(expectedAssetHashes).length !== seenAssetIds.size) {
    throw new Error('WFP_ASSET_DIGEST_MISMATCH');
  }
  return validated;
}

export async function stageWfpReleaseAssetsToR2(options: {
  merchantId: string;
  environment: 'preview' | 'production';
  verified: VerifiedWorkerRelease;
  validatedDeclaredAssets: readonly ValidatedDeclaredAsset[];
  uploadReleaseAsset: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
}): Promise<void> {
  const {
    merchantId,
    environment,
    verified,
    validatedDeclaredAssets,
    uploadReleaseAsset,
  } = options;
  const assetPrefix = '/_baci/assets/';
  if (
    !verified.assets.clientAssetPath.startsWith(assetPrefix) ||
    !verified.assets.cssAssetPath.startsWith(assetPrefix)
  ) {
    throw new Error('WFP_INVALID_ASSET_ID');
  }
  const enc = new TextEncoder();
  const clientBytes = enc.encode(verified.clientCode);
  const cssBytes = enc.encode(verified.cssCode);
  const clientRel = verified.assets.clientAssetPath.slice(assetPrefix.length);
  const cssRel = verified.assets.cssAssetPath.slice(assetPrefix.length);
  const jsType = 'application/javascript; charset=utf-8';
  const cssType = 'text/css; charset=utf-8';
  const normMerchantId =
    environment === 'preview' ? merchantId.toLowerCase() : merchantId;
  const normDigest =
    environment === 'preview'
      ? verified.buildDigest.toLowerCase()
      : verified.buildDigest;
  const base =
    environment === 'preview'
      ? `releases/${normMerchantId}/previews/${normDigest}/assets`
      : `releases/${merchantId}/${verified.buildDigest}/assets`;
  const r2Jobs: [string, Uint8Array, string][] = [
    [`${base}/${clientRel}`, clientBytes, jsType],
    [`${base}/${cssRel}`, cssBytes, cssType],
    ...(environment === 'production'
      ? ([
          [`releases/${merchantId}/bundles/${clientRel}`, clientBytes, jsType],
          [`releases/${merchantId}/bundles/${cssRel}`, cssBytes, cssType],
        ] as [string, Uint8Array, string][])
      : []),
    ...validatedDeclaredAssets.map((item): [string, Uint8Array, string] => [
      `${base}/declared/${item.assetId}`,
      item.bytes,
      item.baseMime,
    ]),
  ];
  for (const [k, b, ct] of r2Jobs) await uploadReleaseAsset(k, b, ct);
  if (environment === 'preview') {
    const assets = r2Jobs.map(([key, , contentType]) => ({ key, contentType }));
    await uploadReleaseAsset(
      `releases/${normMerchantId}/previews/${normDigest}/assets-manifest.json`,
      enc.encode(JSON.stringify({ assetKeys: r2Jobs.map(([k]) => k), assets })),
      'application/json; charset=utf-8'
    );
  }
}

export async function reconcileUnactivatedWfpScript(options: {
  uploadUrl: string;
  token: string;
  fetchImpl: typeof fetch;
  namespace: string;
  scriptName: string;
  merchantId: string;
  buildDigest: string;
  canDeleteScript?: boolean;
  uploadReleaseAsset: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
}): Promise<void> {
  let deleted = false;
  if (options.canDeleteScript !== false) {
    try {
      const delRes = await options.fetchImpl(options.uploadUrl, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${options.token}` },
      });
      await delRes.body?.cancel().catch(() => undefined);
      deleted = delRes.ok || delRes.status === 404;
    } catch {
      deleted = false;
    }
  }
  if (!deleted) {
    const marker = new TextEncoder().encode(
      JSON.stringify({
        namespace: options.namespace,
        scriptName: options.scriptName,
        merchantId: options.merchantId,
        buildDigest: options.buildDigest,
        requiresJanitorReconciliation: true,
        recordedAt: new Date().toISOString(),
      })
    );
    await options
      .uploadReleaseAsset(
        `reconciliation/unactivated/${options.namespace}/${options.scriptName}.json`,
        marker,
        'application/json; charset=utf-8'
      )
      .catch(() => undefined);
  }
}

interface AuditLogsProbeTableLike {
  select?: (cols: string) => {
    eq: (
      col: string,
      val: string
    ) => {
      eq: (
        col: string,
        val: string
      ) => {
        contains: (
          col: string,
          val: Record<string, unknown>
        ) => {
          limit: (
            n: number
          ) => PromiseLike<{ data?: unknown; error?: unknown }>;
        };
      };
    };
  };
}

const NON_RETRYABLE_AUDIT_CODES = new Set(['42501', '22023', '55000', '23505']);

export async function probeCommittedWorkerAuditAttempt(
  auditTable: unknown,
  merchantId: string,
  auditAttemptId: string
): Promise<boolean> {
  const tbl = auditTable as AuditLogsProbeTableLike | null | undefined;
  if (typeof tbl?.select !== 'function') return false;
  const res = await tbl
    .select('id')
    .eq('merchant_id', merchantId)
    .eq('resource_type', 'storefront_worker')
    .contains('changes', { auditAttemptId })
    .limit(1);
  return !res.error && Array.isArray(res.data) && res.data.length > 0;
}

export async function insertWorkerAuditIdempotently(options: {
  insertFn: () => PromiseLike<{ error: unknown }>;
  hasCommittedAttempt?: () => Promise<boolean>;
}): Promise<{ error: unknown }> {
  const first = await options.insertFn();
  if (!first.error) return first;
  const code =
    typeof first.error === 'object' &&
    first.error !== null &&
    'code' in first.error
      ? String((first.error as { code?: unknown }).code ?? '')
      : '';
  if (NON_RETRYABLE_AUDIT_CODES.has(code)) return first;
  if (options.hasCommittedAttempt) {
    try {
      if (await options.hasCommittedAttempt()) return { error: null };
    } catch {
      // Proceed to bounded single retry when read probe fails transiently.
    }
  }
  const second = await options.insertFn();
  if (!second.error || !options.hasCommittedAttempt) return second;
  try {
    if (await options.hasCommittedAttempt()) return { error: null };
  } catch {
    // Preserve second.error when post-retry probe cannot confirm commit.
  }
  return second;
}
