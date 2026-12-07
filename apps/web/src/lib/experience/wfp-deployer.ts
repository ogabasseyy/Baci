import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  extractVerifiedReleaseIdentity,
  type VerifiedWorkerRelease,
  validateDeclaredReleaseAssets,
  verifyCompiledWorkerRelease,
} from './verify-worker-release';

export type WfpDeployEnvironment = 'preview' | 'production';

export const WFP_NAMESPACE_BY_ENV: Readonly<
  Record<WfpDeployEnvironment, string>
> = Object.freeze({
  preview: 'baci-storefront-preview',
  production: 'baci-storefront-prod',
});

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

export interface WfpDeployRequest {
  accountId: string;
  environment: WfpDeployEnvironment;
  action?: 'deploy' | 'rollback';
  actorUserId: string;
  merchantId: string;
  merchantSlug: string;
  release: VerifiedWorkerRelease;
  previewToken?: string;
  prodToken?: string;
  supabase: SupabaseClient;
  fetchImpl?: typeof fetch;
  uploadReleaseAsset: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
  declaredAssets?: ReadonlyArray<{
    assetId: string;
    bytes: Uint8Array;
    contentType: string;
  }>;
}

export interface WfpDeployResult {
  namespace: string;
  scriptName: string;
  buildDigest: string;
  environment: WfpDeployEnvironment;
}

const ACCOUNT_ID_RE = /^[a-f0-9]{32}$/i;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function deriveWfpScriptName(
  merchantId: string,
  buildDigest: string
): string {
  const merchantHash = createHash('sha256')
    .update(merchantId.trim().toLowerCase())
    .digest('hex')
    .slice(0, 12);
  const cleanDigest = buildDigest.toLowerCase().slice(0, 32);
  const name = `sf_${merchantHash}_${cleanDigest}`;
  if (!/^[a-z0-9_][a-z0-9-_]{0,62}$/.test(name)) {
    throw new Error('WFP_INVALID_SCRIPT_NAME');
  }
  return name;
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

function selectScopedWfpToken(
  environment: WfpDeployEnvironment,
  previewToken?: string,
  prodToken?: string
): string {
  const prev = previewToken?.trim() ?? '';
  const prod = prodToken?.trim() ?? '';
  if (prev && prod && prev === prod) {
    throw new Error('WFP_TOKEN_REUSE_FORBIDDEN');
  }
  const chosen = environment === 'preview' ? prev : prod;
  if (!chosen) {
    throw new Error(
      environment === 'preview'
        ? 'MISSING_CF_WFP_PREVIEW_TOKEN'
        : 'MISSING_CF_WFP_PROD_TOKEN'
    );
  }
  return chosen;
}

export async function deployStorefrontWorkerToWfp(
  input: WfpDeployRequest
): Promise<WfpDeployResult> {
  if (!ACCOUNT_ID_RE.test(input.accountId)) {
    throw new Error('WFP_INVALID_ACCOUNT_ID');
  }
  if (!UUID_RE.test(input.merchantId) || !UUID_RE.test(input.actorUserId)) {
    throw new Error('WFP_INVALID_IDENTITY');
  }
  if (!SLUG_RE.test(input.merchantSlug)) {
    throw new Error('WFP_INVALID_MERCHANT_SLUG');
  }

  const token = selectScopedWfpToken(
    input.environment,
    input.previewToken,
    input.prodToken
  );
  const verified = verifyCompiledWorkerRelease(input.release);
  const releaseIdentity = extractVerifiedReleaseIdentity(verified);
  if (
    !releaseIdentity?.merchantId ||
    releaseIdentity.merchantId !== input.merchantId.toLowerCase() ||
    releaseIdentity.merchantSlug !== input.merchantSlug
  ) {
    throw new Error('WFP_RELEASE_TENANT_MISMATCH');
  }
  if (typeof input.uploadReleaseAsset !== 'function') {
    throw new Error('WFP_RELEASE_ASSET_UPLOADER_REQUIRED');
  }
  const validatedDeclaredAssets = validateDeclaredReleaseAssets(
    input.declaredAssets,
    releaseIdentity.assetHashes
  );
  const namespace = WFP_NAMESPACE_BY_ENV[input.environment];
  const scriptName = deriveWfpScriptName(
    input.merchantId,
    verified.buildDigest
  );
  const metadata = buildZeroBindingWfpMetadata(
    input.merchantId,
    verified.buildDigest
  );

  const auditAction =
    input.action === 'rollback'
      ? 'storefront_worker_rollback'
      : input.environment === 'production'
        ? 'storefront_worker_prod_deploy'
        : 'storefront_worker_preview_deploy';

  const writeAudit = (status: 'success' | 'failure', errorMessage?: string) =>
    input.supabase.from('audit_logs').insert({
      user_id: input.actorUserId,
      merchant_id: input.merchantId,
      action: auditAction,
      resource_type: 'storefront_worker',
      resource_id: scriptName,
      changes: {
        environment: input.environment,
        namespace,
        buildDigest: verified.buildDigest,
        ...(status === 'success' ? { merchantSlug: input.merchantSlug } : {}),
      },
      status,
      ...(errorMessage ? { error_message: errorMessage } : {}),
    });

  // Upload content-addressed R2 release assets BEFORE the WfP namespace PUT so an asset write
  // failure never leaves a reachable script without its JS/CSS/declared assets in R2.
  try {
    const enc = new TextEncoder();
    const clientBytes = enc.encode(verified.clientCode);
    const cssBytes = enc.encode(verified.cssCode);
    const clientRel = verified.assets.clientAssetPath.slice(14);
    const cssRel = verified.assets.cssAssetPath.slice(14);
    const jsType = 'application/javascript; charset=utf-8';
    const cssType = 'text/css; charset=utf-8';
    const base = `releases/${input.merchantId}/${verified.buildDigest}/assets`;
    const r2Jobs: [string, Uint8Array, string][] = [
      [`${base}/${clientRel}`, clientBytes, jsType],
      [`${base}/${cssRel}`, cssBytes, cssType],
      ...(input.environment === 'production'
        ? ([
            [
              `releases/${input.merchantId}/bundles/${clientRel}`,
              clientBytes,
              jsType,
            ],
            [
              `releases/${input.merchantId}/bundles/${cssRel}`,
              cssBytes,
              cssType,
            ],
          ] as [string, Uint8Array, string][])
        : []),
      ...validatedDeclaredAssets.map((item): [string, Uint8Array, string] => [
        `${base}/declared/${item.assetId}`,
        item.bytes,
        item.baseMime,
      ]),
    ];
    for (const [k, b, ct] of r2Jobs) await input.uploadReleaseAsset(k, b, ct);
  } catch {
    const assetFailAudit = await writeAudit(
      'failure',
      'R2 release asset upload failed before Cloudflare WfP upload'
    );
    if (assetFailAudit.error) {
      throw new Error('WFP_ASSET_UPLOAD_AND_AUDIT_FAILED');
    }
    throw new Error('WFP_ASSET_UPLOAD_FAILED');
  }

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append(
    'worker.mjs',
    new Blob([verified.workerCode], {
      type: 'application/javascript+module',
    }),
    'worker.mjs'
  );

  const fetchFn = input.fetchImpl ?? fetch;
  const uploadUrl = `https://api.cloudflare.com/client/v4/accounts/${input.accountId}/workers/dispatch/namespaces/${encodeURIComponent(namespace)}/scripts/${encodeURIComponent(scriptName)}`;
  let cfRes: Response;
  try {
    cfRes = await fetchFn(uploadUrl, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
  } catch {
    const netAudit = await writeAudit(
      'failure',
      'Cloudflare WfP upload network request failed'
    );
    if (netAudit.error) {
      throw new Error('WFP_UPLOAD_AND_AUDIT_FAILED_NETWORK');
    }
    throw new Error('WFP_UPLOAD_NETWORK_FAILED');
  }

  if (!cfRes.ok) {
    const failAudit = await writeAudit(
      'failure',
      `Cloudflare WfP upload failed with HTTP ${cfRes.status}`
    );
    if (failAudit.error) {
      throw new Error(`WFP_UPLOAD_AND_AUDIT_FAILED_${cfRes.status}`);
    }
    throw new Error(`WFP_UPLOAD_FAILED_${cfRes.status}`);
  }

  const auditInsert = await writeAudit('success');
  if (auditInsert.error) {
    throw new Error('WFP_AUDIT_LOG_WRITE_FAILED');
  }

  return {
    namespace,
    scriptName,
    buildDigest: verified.buildDigest,
    environment: input.environment,
  };
}
