import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  extractVerifiedReleaseIdentity,
  type VerifiedWorkerRelease,
  verifyCompiledWorkerRelease,
} from './verify-worker-release';
import {
  stageWfpReleaseAssetsToR2,
  validateDeclaredReleaseAssets,
} from './wfp-release-assets';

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
  afterUploadBeforeAudit?: (result: WfpDeployResult) => Promise<void>;
  rollbackAfterAuditFailure?: (result: WfpDeployResult) => Promise<void>;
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
  if (!ACCOUNT_ID_RE.test(input.accountId))
    throw new Error('WFP_INVALID_ACCOUNT_ID');
  if (!UUID_RE.test(input.merchantId) || !UUID_RE.test(input.actorUserId))
    throw new Error('WFP_INVALID_IDENTITY');
  if (!SLUG_RE.test(input.merchantSlug))
    throw new Error('WFP_INVALID_MERCHANT_SLUG');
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
  if (!releaseIdentity.cspAllowlist)
    throw new Error('WFP_RELEASE_UNSIGNED_CSP_ALLOWLIST');
  if (typeof input.uploadReleaseAsset !== 'function')
    throw new Error('WFP_RELEASE_ASSET_UPLOADER_REQUIRED');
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

  const writeAudit = (
    status: 'success' | 'failure',
    errorMessage?: string,
    extraChanges?: Record<string, unknown>
  ) =>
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
        ...extraChanges,
      },
      status,
      ...(errorMessage ? { error_message: errorMessage } : {}),
    });

  const failWithAudit = async (
    message: string,
    primaryCode: string,
    combinedCode: string,
    extraChanges?: Record<string, unknown>
  ): Promise<never> => {
    const res = await writeAudit('failure', message, extraChanges);
    throw new Error(res.error ? combinedCode : primaryCode);
  };

  // Upload content-addressed R2 release assets BEFORE the WfP namespace PUT so an asset write
  // failure never leaves a reachable script without its JS/CSS/declared assets in R2.
  try {
    await stageWfpReleaseAssetsToR2({
      merchantId: input.merchantId,
      environment: input.environment,
      verified,
      validatedDeclaredAssets,
      uploadReleaseAsset: input.uploadReleaseAsset,
    });
  } catch {
    return failWithAudit(
      'R2 release asset upload failed before Cloudflare WfP upload',
      'WFP_ASSET_UPLOAD_FAILED',
      'WFP_ASSET_UPLOAD_AND_AUDIT_FAILED'
    );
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
    return failWithAudit(
      'Cloudflare WfP upload network request failed',
      'WFP_UPLOAD_NETWORK_FAILED',
      'WFP_UPLOAD_AND_AUDIT_FAILED_NETWORK'
    );
  }

  if (!cfRes.ok) {
    return failWithAudit(
      `Cloudflare WfP upload failed with HTTP ${cfRes.status}`,
      `WFP_UPLOAD_FAILED_${cfRes.status}`,
      `WFP_UPLOAD_AND_AUDIT_FAILED_${cfRes.status}`
    );
  }

  const deployResult: WfpDeployResult = {
    namespace,
    scriptName,
    buildDigest: verified.buildDigest,
    environment: input.environment,
  };

  if (input.afterUploadBeforeAudit) {
    try {
      await input.afterUploadBeforeAudit(deployResult);
    } catch {
      // Content-addressed script names (`sf_<merchant>_<digest>`) may already be
      // referenced by an active R2 routing descriptor during idempotent retries or
      // domain updates; record `unactivatedScriptName` for janitor reconciliation
      // rather than deleting a potentially live namespace script.
      return failWithAudit(
        'R2 routing descriptor activation failed after Cloudflare WfP upload',
        'WFP_ROUTING_WRITE_FAILED',
        'WFP_ROUTING_WRITE_AND_AUDIT_FAILED',
        {
          unactivatedScriptName: scriptName,
          requiresJanitorReconciliation: true,
        }
      );
    }
  }

  let auditInsert = await writeAudit('success');
  if (auditInsert.error) {
    auditInsert = await writeAudit('success');
  }
  if (auditInsert.error) {
    await input
      .rollbackAfterAuditFailure?.(deployResult)
      .catch(() => undefined);
    throw new Error('WFP_AUDIT_LOG_WRITE_FAILED');
  }

  return deployResult;
}
