import type { SupabaseClient } from '@supabase/supabase-js';
import {
  extractVerifiedReleaseIdentity,
  type VerifiedWorkerRelease,
  verifyCompiledWorkerRelease,
} from './verify-worker-release';
import {
  buildWfpUploadForm,
  buildZeroBindingWfpMetadata,
  deriveWfpScriptName,
  insertWorkerAuditIdempotently,
  isSuccessfulCloudflareEnvelope,
  probeCommittedWorkerAuditAttempt,
  reconcileUnactivatedWfpScript,
  selectScopedWfpToken,
  stageWfpReleaseAssetsToR2,
  validateDeclaredReleaseAssets,
  WFP_NAMESPACE_BY_ENV,
} from './wfp-release-assets';
import {
  assertDeployerActorOwnsMerchant,
  recordStorefrontWorkerAuditLog,
} from './wfp-worker-audit-log';

export {
  buildZeroBindingWfpMetadata,
  deriveWfpScriptName,
  WFP_NAMESPACE_BY_ENV,
  type WfpWorkerUploadMetadata,
} from './wfp-release-assets';
export type WfpDeployEnvironment = 'preview' | 'production';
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
  brokerAuditToken?: string;
  supabase: SupabaseClient;
  fetchImpl?: typeof fetch;
  uploadReleaseAsset: (k: string, b: Uint8Array, ct: string) => Promise<void>;
  declaredAssets?: ReadonlyArray<{
    assetId: string;
    bytes: Uint8Array;
    contentType: string;
  }>;
  afterUploadBeforeAudit?: (result: WfpDeployResult) => Promise<void>;
  rollbackAfterAuditFailure?: (result: WfpDeployResult) => Promise<void>;
  canDeleteUploadedScriptOnRollback?: (result: WfpDeployResult) => boolean;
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
  const { supabase, actorUserId, merchantId, merchantSlug } = input;
  await assertDeployerActorOwnsMerchant({
    supabase,
    actorUserId,
    merchantId,
    merchantSlug,
  });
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
  const auditAttemptId = crypto.randomUUID();
  const writeAudit = (
    status: 'success' | 'failure',
    errorMessage?: string,
    extraChanges?: Record<string, unknown>
  ) =>
    recordStorefrontWorkerAuditLog({
      supabase: input.supabase,
      merchantId: input.merchantId,
      action: auditAction,
      resourceId: scriptName,
      status,
      brokerAuditToken: input.brokerAuditToken,
      changes: {
        environment: input.environment,
        namespace,
        buildDigest: verified.buildDigest,
        ...(status === 'success'
          ? { merchantSlug: input.merchantSlug, auditAttemptId }
          : {}),
        ...extraChanges,
      },
      errorMessage,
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
  const form = buildWfpUploadForm(metadata, verified.workerCode);
  const fetchFn = input.fetchImpl ?? fetch;
  const uploadUrl = `https://api.cloudflare.com/client/v4/accounts/${input.accountId}/workers/dispatch/namespaces/${encodeURIComponent(namespace)}/scripts/${encodeURIComponent(scriptName)}`;
  const deployResult: WfpDeployResult = {
    namespace,
    scriptName,
    buildDigest: verified.buildDigest,
    environment: input.environment,
  };
  const baseReconOpts = {
    uploadUrl,
    token,
    fetchImpl: fetchFn,
    namespace,
    scriptName,
    merchantId: input.merchantId,
    buildDigest: verified.buildDigest,
    uploadReleaseAsset: input.uploadReleaseAsset,
  };
  const reconcileScript = (canDeleteScript: boolean) =>
    reconcileUnactivatedWfpScript({ ...baseReconOpts, canDeleteScript });
  const failAmbiguousUpload = async (
    reason: string,
    errCode: string,
    dualErrCode: string
  ): Promise<never> => {
    const scriptDeleted = await reconcileScript(
      input.canDeleteUploadedScriptOnRollback?.(deployResult) ?? false
    );
    return failWithAudit(reason, errCode, dualErrCode, {
      unactivatedScriptName: scriptName,
      scriptDeleted,
      requiresJanitorReconciliation: !scriptDeleted,
    });
  };
  let cfRes: Response;
  try {
    cfRes = await fetchFn(uploadUrl, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
  } catch {
    return failAmbiguousUpload(
      'Cloudflare WfP upload network request failed',
      'WFP_UPLOAD_NETWORK_FAILED',
      'WFP_UPLOAD_AND_AUDIT_FAILED_NETWORK'
    );
  }
  if (!cfRes.ok) {
    await cfRes.body?.cancel().catch(() => undefined);
    return failAmbiguousUpload(
      `Cloudflare WfP upload failed with HTTP ${cfRes.status}`,
      `WFP_UPLOAD_FAILED_${cfRes.status}`,
      `WFP_UPLOAD_AND_AUDIT_FAILED_${cfRes.status}`
    );
  }
  const cfEnvelope = await cfRes.json().catch(() => null);
  if (!isSuccessfulCloudflareEnvelope(cfEnvelope)) {
    return failAmbiguousUpload(
      'Cloudflare WfP upload returned an unsuccessful API envelope',
      'WFP_UPLOAD_ENVELOPE_FAILED',
      'WFP_UPLOAD_ENVELOPE_AND_AUDIT_FAILED'
    );
  }
  const cleanupUnactivatedUpload = async (res: WfpDeployResult) => {
    const rollbackOk = input.rollbackAfterAuditFailure
      ? await input.rollbackAfterAuditFailure(res).then(
          () => true,
          () => false
        )
      : true;
    const scriptDeleted = await reconcileScript(
      rollbackOk && (input.canDeleteUploadedScriptOnRollback?.(res) ?? false)
    );
    return { rollbackOk, scriptDeleted };
  };
  if (input.afterUploadBeforeAudit) {
    try {
      await input.afterUploadBeforeAudit(deployResult);
    } catch (err) {
      await cleanupUnactivatedUpload(deployResult);
      if (err instanceof Error && err.message === 'WFP_PROMOTION_SUPERSEDED')
        throw err;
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
  const hasCommittedAttempt = () =>
    probeCommittedWorkerAuditAttempt(
      input.supabase.from('audit_logs'),
      input.merchantId,
      auditAttemptId
    );
  const auditInsert = await insertWorkerAuditIdempotently({
    insertFn: () => writeAudit('success'),
    hasCommittedAttempt,
  });
  if (auditInsert.error) {
    const { rollbackOk, scriptDeleted } =
      await cleanupUnactivatedUpload(deployResult);
    await writeAudit(
      'failure',
      scriptDeleted
        ? 'Final storefront_worker success audit write failed; unactivated upload rolled back'
        : 'Final storefront_worker success audit write failed; queued for janitor reconciliation',
      {
        rolledBackAfterSuccessAuditFailure: rollbackOk && scriptDeleted,
        scriptDeleted,
        requiresJanitorReconciliation: !scriptDeleted,
      }
    ).catch(() => undefined);
    throw new Error('WFP_AUDIT_LOG_WRITE_FAILED');
  }
  return deployResult;
}
