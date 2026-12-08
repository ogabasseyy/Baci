// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  createOrbitExperienceManifest,
  createOrbitInitialAppSource,
} from '../../../tools/experience-runner/milestone1-orbit-fixture';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import {
  buildZeroBindingWfpMetadata,
  deployStorefrontWorkerToWfp,
} from './wfp-deployer';

const ACCOUNT_ID = '17f9bcc57406cccc35f867a0545fa5ed';
const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';

describe('wfp-deployer (zero-binding upload & split preview/prod tokens)', () => {
  it('enforces bindings: [] in multipart metadata, rejects preview/prod token reuse, and records storefront_worker_* audit logs', async () => {
    const metadata = buildZeroBindingWfpMetadata(MERCHANT_ID, 'b'.repeat(64));
    expect(metadata.bindings).toEqual([]);
    expect('keep_bindings' in metadata).toBe(false);
    expect(metadata.compatibility_flags).toEqual([]);

    const release = await compileExperienceWorkerRelease({
      manifest: createOrbitExperienceManifest(createOrbitInitialAppSource()),
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });

    const makeFromWithOwnedMerchant = (auditTableHandler?: () => unknown) => {
      return (table: string) => {
        if (table === 'merchants') {
          const q = {
            select: () => q,
            eq: () => q,
            maybeSingle: async () => ({
              data: {
                id: MERCHANT_ID,
                slug: 'orbit-gadgets',
                user_id: ACTOR_ID,
              },
              error: null,
            }),
          };
          return q;
        }
        return auditTableHandler ? auditTableHandler() : { select: undefined };
      };
    };

    const ownerAuth = {
      getUser: async () => ({
        data: { user: { id: ACTOR_ID } },
        error: null,
      }),
    };
    const auditRows: Record<string, unknown>[] = [];
    const mockSupabase = {
      auth: ownerAuth,
      rpc: async (fn: string, args: Record<string, unknown>) => {
        expect(fn).toBe('record_storefront_worker_audit_log');
        expect(args.p_changes).not.toHaveProperty('brokerToken');
        auditRows.push({
          user_id: ACTOR_ID,
          merchant_id: args.p_merchant_id,
          action: args.p_action,
          resource_type: 'storefront_worker',
          resource_id: args.p_resource_id,
          changes: args.p_changes,
          status: args.p_status,
          error_message: args.p_error_message,
          broker_token_param: args.p_broker_token,
        });
        return { data: null, error: null };
      },
      from: makeFromWithOwnedMerchant(),
    } as never as SupabaseClient;

    // Identical preview and prod tokens must fail closed
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'same-token',
        prodToken: 'same-token',
        supabase: mockSupabase,
        uploadReleaseAsset: async () => {},
      })
    ).rejects.toThrow('WFP_TOKEN_REUSE_FORBIDDEN');

    // Cross-tenant promotion fails closed independently on wrong merchantId OR wrong merchantSlug
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: '99999999-9999-4999-8999-999999999999',
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: mockSupabase,
        uploadReleaseAsset: async () => {},
      })
    ).rejects.toThrow('WFP_RELEASE_TENANT_MISMATCH');
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'other-store',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: mockSupabase,
        uploadReleaseAsset: async () => {},
      })
    ).rejects.toThrow('WFP_RELEASE_TENANT_MISMATCH');
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: mockSupabase,
        uploadReleaseAsset: undefined as never,
      })
    ).rejects.toThrow('WFP_RELEASE_ASSET_UPLOADER_REQUIRED');

    let capturedUrl = '';
    let capturedAuth = '';
    let capturedMetadataJson = '';
    const uploadedAssets: string[] = [];

    const mockFetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        capturedUrl = String(input);
        capturedAuth =
          (init?.headers as Record<string, string> | undefined)
            ?.authorization ?? '';
        const form = init?.body as FormData;
        const metaPart = form.get('metadata');
        if (metaPart instanceof Blob) {
          capturedMetadataJson = await metaPart.text();
        }
        return Response.json({ success: true, result: {} });
      }
    );

    const deployed = await deployStorefrontWorkerToWfp({
      accountId: ACCOUNT_ID,
      environment: 'production',
      actorUserId: ACTOR_ID,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      release,
      previewToken: 'preview-ns-placeholder',
      prodToken: 'prod-ns-placeholder',
      brokerAuditToken: 'b'.repeat(32),
      supabase: mockSupabase,
      fetchImpl: mockFetch as typeof fetch,
      uploadReleaseAsset: async (key) => {
        uploadedAssets.push(key);
      },
    });

    expect(deployed.namespace).toBe('baci-storefront-prod');
    expect(deployed.scriptName).toMatch(/^sf_[a-f0-9]{12}_[a-f0-9]{32}$/);
    expect(capturedAuth).toBe('Bearer prod-ns-placeholder');
    expect(capturedUrl).toContain(
      '/workers/dispatch/namespaces/baci-storefront-prod/scripts/sf_'
    );
    const parsedMeta = JSON.parse(capturedMetadataJson) as {
      bindings: unknown[];
      compatibility_flags: unknown[];
      main_module: string;
    };
    expect(parsedMeta.bindings).toEqual([]);
    expect(parsedMeta.compatibility_flags).toEqual([]);
    expect(parsedMeta.main_module).toBe('worker.mjs');
    const expectedClientSuffix = release.assets.clientAssetPath.replace(
      '/_baci/assets/',
      '/assets/'
    );
    const expectedCssSuffix = release.assets.cssAssetPath.replace(
      '/_baci/assets/',
      '/assets/'
    );
    expect(uploadedAssets.some((k) => k.endsWith(expectedClientSuffix))).toBe(
      true
    );
    expect(uploadedAssets.some((k) => k.endsWith(expectedCssSuffix))).toBe(
      true
    );
    expect(
      uploadedAssets.some((k) =>
        k.startsWith(`releases/${MERCHANT_ID}/bundles/`)
      )
    ).toBe(false);
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.broker_token_param).toBe('b'.repeat(32));
    expect(auditRows[0]?.changes).not.toHaveProperty('brokerToken');

    // Restores combined failure error when both WfP upload and failure audit insert fail
    const failingAuditSupabase = {
      auth: ownerAuth,
      rpc: async () => ({ data: null, error: { message: 'rls denied' } }),
      from: makeFromWithOwnedMerchant(),
    } as never as SupabaseClient;
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: failingAuditSupabase,
        fetchImpl: (async () =>
          new Response('upstream fail', { status: 503 })) as typeof fetch,
        uploadReleaseAsset: async () => {},
      })
    ).rejects.toThrow('WFP_UPLOAD_AND_AUDIT_FAILED_503');

    // Records failure audit row when Cloudflare WfP PUT rejects with a network/TLS error
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: mockSupabase,
        fetchImpl: (async () => {
          throw new TypeError('fetch failed');
        }) as typeof fetch,
        uploadReleaseAsset: async () => {},
      })
    ).rejects.toThrow('WFP_UPLOAD_NETWORK_FAILED');

    // Records failure audit row and skips WfP namespace PUT when R2 release-asset upload rejects
    const unusedWfpFetch = vi.fn(async () =>
      Response.json({ success: true, result: {} })
    );
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: mockSupabase,
        fetchImpl: unusedWfpFetch as typeof fetch,
        uploadReleaseAsset: async () => {
          throw new Error('R2 network error');
        },
      })
    ).rejects.toThrow('WFP_ASSET_UPLOAD_FAILED');
    expect(unusedWfpFetch).not.toHaveBeenCalled();
    expect(auditRows[auditRows.length - 1]).toMatchObject({
      status: 'failure',
      action: 'storefront_worker_prod_deploy',
    });
    expect(auditRows[0]).toMatchObject({
      user_id: ACTOR_ID,
      merchant_id: MERCHANT_ID,
      action: 'storefront_worker_prod_deploy',
      resource_type: 'storefront_worker',
      status: 'success',
    });

    // Preserves content-addressed WfP script (never DELETEs a potentially live script), invokes rollbackAfterAuditFailure, and logs janitor marker when routing activation fails
    const methodsSeen: string[] = [];
    const routingRollbackSpy = vi.fn(async () => {});
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: mockSupabase,
        fetchImpl: (async (_url, init) => {
          methodsSeen.push(init?.method ?? 'GET');
          return Response.json({ success: true, result: {} });
        }) as typeof fetch,
        uploadReleaseAsset: async () => {},
        afterUploadBeforeAudit: async () => {
          throw new Error('R2 routing write failed');
        },
        rollbackAfterAuditFailure: routingRollbackSpy,
      })
    ).rejects.toThrow('WFP_ROUTING_WRITE_FAILED');
    expect(methodsSeen).toEqual(['PUT']);
    expect(routingRollbackSpy).toHaveBeenCalledTimes(1);
    expect(auditRows[auditRows.length - 1]).toMatchObject({
      status: 'failure',
      changes: expect.objectContaining({
        unactivatedScriptName: deployed.scriptName,
        requiresJanitorReconciliation: true,
      }),
    });

    // Retries post-activation success audit once, invokes rollbackAfterAuditFailure, writes durable R2 reconciliation record on double audit failure, and DELETEs brand-new unactivated script when authorized
    const rollbackSpy = vi.fn(async () => {});
    const reconciliationKeys: string[] = [];
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: failingAuditSupabase,
        fetchImpl: (async () =>
          Response.json({ success: true, result: {} })) as typeof fetch,
        uploadReleaseAsset: async (k) => {
          reconciliationKeys.push(k);
        },
        afterUploadBeforeAudit: async () => {},
        rollbackAfterAuditFailure: rollbackSpy,
      })
    ).rejects.toThrow('WFP_AUDIT_LOG_WRITE_FAILED');
    expect(rollbackSpy).toHaveBeenCalledTimes(1);
    expect(
      reconciliationKeys.some((k) =>
        k.startsWith('reconciliation/unactivated/baci-storefront-prod/')
      )
    ).toBe(true);

    const deleteMethods: string[] = [];
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: failingAuditSupabase,
        fetchImpl: (async (_u, init) => {
          deleteMethods.push(init?.method ?? 'GET');
          return Response.json({ success: true, result: {} });
        }) as typeof fetch,
        uploadReleaseAsset: async () => {},
        rollbackAfterAuditFailure: rollbackSpy,
        canDeleteUploadedScriptOnRollback: () => true,
      })
    ).rejects.toThrow('WFP_AUDIT_LOG_WRITE_FAILED');
    expect(deleteMethods).toEqual(['PUT', 'DELETE']);

    // Preserves the uploaded script and records reconciliation marker when routing rollback fails even if canDeleteUploadedScriptOnRollback returns true
    const failedRollbackMethods: string[] = [];
    const failedRollbackReconKeys: string[] = [];
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: failingAuditSupabase,
        fetchImpl: (async (_u, init) => {
          failedRollbackMethods.push(init?.method ?? 'GET');
          return Response.json({ success: true, result: {} });
        }) as typeof fetch,
        uploadReleaseAsset: async (k) => {
          failedRollbackReconKeys.push(k);
        },
        rollbackAfterAuditFailure: async () => {
          throw new Error('R2 slug descriptor rollback failed');
        },
        canDeleteUploadedScriptOnRollback: () => true,
      })
    ).rejects.toThrow('WFP_AUDIT_LOG_WRITE_FAILED');
    expect(failedRollbackMethods).toEqual(['PUT']);
    expect(
      failedRollbackReconKeys.some((k) =>
        k.startsWith('reconciliation/unactivated/baci-storefront-prod/')
      )
    ).toBe(true);

    // Ambiguous PostgREST insert error that already committed auditAttemptId is detected via probe without writing a duplicate success row
    const committedRows: Record<string, unknown>[] = [];
    let insertCalls = 0;
    const ambiguousCommitSupabase = {
      auth: ownerAuth,
      rpc: async (_fn: string, args: Record<string, unknown>) => {
        insertCalls++;
        committedRows.push({ changes: args.p_changes });
        return {
          data: null,
          error: { message: 'upstream socket closed after commit' },
        };
      },
      from: makeFromWithOwnedMerchant(() => {
        const tbl = {
          select: () => tbl,
          eq: () => tbl,
          contains: (_col: string, needle: Record<string, unknown>) => ({
            limit: async () => ({
              data: committedRows.filter(
                (r) =>
                  (r.changes as { auditAttemptId?: string })?.auditAttemptId ===
                  needle.auditAttemptId
              ),
              error: null,
            }),
          }),
        };
        return tbl;
      }),
    } as never as SupabaseClient;
    await deployStorefrontWorkerToWfp({
      accountId: ACCOUNT_ID,
      environment: 'production',
      actorUserId: ACTOR_ID,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      release,
      previewToken: 'preview-ns-placeholder',
      prodToken: 'prod-ns-placeholder',
      supabase: ambiguousCommitSupabase,
      fetchImpl: (async () =>
        Response.json({ success: true, result: {} })) as typeof fetch,
      uploadReleaseAsset: async () => {},
    });
    expect(insertCalls).toBe(1);
    expect(committedRows).toHaveLength(1);

    // Rejects HTTP 200 Cloudflare responses with `{ success: false }` before activating R2 descriptors or logging success
    const activationAfterEnvelopeFail = vi.fn(async () => {});
    const beforeEnvelopeAuditCount = auditRows.length;
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: mockSupabase,
        fetchImpl: (async () =>
          Response.json(
            { success: false, errors: [{ code: 10021, message: 'bad' }] },
            { status: 200 }
          )) as typeof fetch,
        uploadReleaseAsset: async () => {},
        afterUploadBeforeAudit: activationAfterEnvelopeFail,
      })
    ).rejects.toThrow('WFP_UPLOAD_ENVELOPE_FAILED');
    expect(activationAfterEnvelopeFail).not.toHaveBeenCalled();
    expect(auditRows).toHaveLength(beforeEnvelopeAuditCount + 1);
    expect(auditRows[auditRows.length - 1]).toMatchObject({
      status: 'failure',
      action: 'storefront_worker_prod_deploy',
    });

    // Records a best-effort failure audit explaining rollback when the final success audit insert fails transiently
    const transientFailAudits: Record<string, unknown>[] = [];
    let successAttemptCount = 0;
    const transientSuccessFailSupabase = {
      auth: ownerAuth,
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (fn === 'record_storefront_worker_audit_log') {
          if (args.p_status === 'success') {
            successAttemptCount++;
            return { data: null, error: { message: 'transient write error' } };
          }
          transientFailAudits.push(args);
        }
        return { data: null, error: null };
      },
      from: makeFromWithOwnedMerchant(() => {
        const tbl = {
          select: () => tbl,
          eq: () => tbl,
          contains: () => ({ limit: async () => ({ data: [], error: null }) }),
        };
        return tbl;
      }),
    } as never as SupabaseClient;
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: transientSuccessFailSupabase,
        fetchImpl: (async () =>
          Response.json({ success: true, result: {} })) as typeof fetch,
        uploadReleaseAsset: async () => {},
        canDeleteUploadedScriptOnRollback: () => true,
      })
    ).rejects.toThrow('WFP_AUDIT_LOG_WRITE_FAILED');
    expect(successAttemptCount).toBeGreaterThan(0);
    expect(transientFailAudits).toEqual([
      expect.objectContaining({
        p_status: 'failure',
        p_changes: expect.objectContaining({
          rolledBackAfterSuccessAuditFailure: true,
          scriptDeleted: true,
          requiresJanitorReconciliation: false,
        }),
      }),
    ]);

    // Treats PostgreSQL 23505 unique_violation on retry as already-committed even when commit probe misses (no duplicate rows or false rollback)
    let uniqueCalls = 0;
    const uniqueConflictRetrySupabase = {
      auth: ownerAuth,
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (
          fn === 'record_storefront_worker_audit_log' &&
          args.p_status === 'success'
        ) {
          uniqueCalls += 1;
          if (uniqueCalls === 1) {
            return {
              data: null,
              error: { message: 'post-commit HTTP socket reset' },
            };
          }
          return {
            data: null,
            error: {
              code: '23505',
              message:
                'duplicate key value violates unique constraint "idx_audit_logs_storefront_worker_attempt_unique"',
            },
          };
        }
        return { data: null, error: null };
      },
      from: makeFromWithOwnedMerchant(() => {
        const tbl = {
          select: () => tbl,
          eq: () => tbl,
          contains: () => ({
            limit: async () => ({ data: [], error: null }),
          }),
        };
        return tbl;
      }),
    } as never as SupabaseClient;
    const idempotentRes = await deployStorefrontWorkerToWfp({
      accountId: ACCOUNT_ID,
      environment: 'production',
      actorUserId: ACTOR_ID,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      release,
      previewToken: 'preview-ns-placeholder',
      prodToken: 'prod-ns-placeholder',
      supabase: uniqueConflictRetrySupabase,
      fetchImpl: (async () =>
        Response.json({ success: true, result: {} })) as typeof fetch,
      uploadReleaseAsset: async () => {},
    });
    expect(idempotentRes.buildDigest).toBe(release.buildDigest);
    expect(uniqueCalls).toBe(2);

    // Mismatched auth.getUser() session or non-owner merchants.user_id fails BEFORE any R2 put or Cloudflare PUT
    const unauthorizedR2Put = vi.fn();
    const unauthorizedCfFetch = vi.fn();
    const sessionMismatchSupabase = {
      auth: {
        getUser: async () => ({
          data: { user: { id: '77777777-7777-4777-8777-777777777777' } },
          error: null,
        }),
      },
      from: makeFromWithOwnedMerchant(),
      rpc: async () => ({ data: null, error: null }),
    } as never as SupabaseClient;
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: sessionMismatchSupabase,
        fetchImpl: unauthorizedCfFetch as unknown as typeof fetch,
        uploadReleaseAsset: unauthorizedR2Put,
      })
    ).rejects.toThrow('WFP_ACTOR_SESSION_MISMATCH');
    expect(unauthorizedR2Put).not.toHaveBeenCalled();
    expect(unauthorizedCfFetch).not.toHaveBeenCalled();

    const authlessSupabase = {
      from: makeFromWithOwnedMerchant(),
      rpc: async () => ({ data: null, error: null }),
    } as never as SupabaseClient;
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: authlessSupabase,
        fetchImpl: unauthorizedCfFetch as unknown as typeof fetch,
        uploadReleaseAsset: unauthorizedR2Put,
      })
    ).rejects.toThrow('WFP_ACTOR_SESSION_MISMATCH');
    expect(unauthorizedR2Put).not.toHaveBeenCalled();
    expect(unauthorizedCfFetch).not.toHaveBeenCalled();

    const nonOwnerSupabase = {
      auth: ownerAuth,
      from: () => {
        const q = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({
            data: {
              id: MERCHANT_ID,
              slug: 'orbit-gadgets',
              user_id: '88888888-8888-4888-8888-888888888888',
            },
            error: null,
          }),
        };
        return q;
      },
      rpc: async () => ({ data: null, error: null }),
    } as never as SupabaseClient;
    await expect(
      deployStorefrontWorkerToWfp({
        accountId: ACCOUNT_ID,
        environment: 'production',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        release,
        previewToken: 'preview-ns-placeholder',
        prodToken: 'prod-ns-placeholder',
        supabase: nonOwnerSupabase,
        fetchImpl: unauthorizedCfFetch as unknown as typeof fetch,
        uploadReleaseAsset: unauthorizedR2Put,
      })
    ).rejects.toThrow('WFP_MERCHANT_SLUG_OWNERSHIP_MISMATCH');
    expect(unauthorizedR2Put).not.toHaveBeenCalled();
    expect(unauthorizedCfFetch).not.toHaveBeenCalled();
  });
});
