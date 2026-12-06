// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  createOrbitExperienceManifest,
  createOrbitInitialAppSource,
} from '../../../tools/experience-runner/milestone1-orbit-fixture';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { createWfpExperienceBroker } from './wfp-lifecycle-broker';

const ACCOUNT_ID = '17f9bcc57406cccc35f867a0545fa5ed';
const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';

describe('createWfpExperienceBroker', () => {
  it('promotes preview, publish, and rollback releases with scoped tokens, R2 routing descriptors, and audit actions', async () => {
    const release = await compileExperienceWorkerRelease({
      manifest: createOrbitExperienceManifest(createOrbitInitialAppSource()),
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });

    const r2Objects = new Map<string, string>();
    const auditActions: string[] = [];

    const mockSupabase = {
      from: () => ({
        insert: async (row: { action: string }) => {
          auditActions.push(row.action);
          return { error: null };
        },
      }),
    } as unknown as SupabaseClient;

    const mockFetch = vi.fn(async () =>
      Response.json({ success: true, result: {} })
    );

    const broker = createWfpExperienceBroker({
      accountId: ACCOUNT_ID,
      previewToken: 'preview-token-1',
      prodToken: 'prod-token-2',
      fetchImpl: mockFetch as typeof fetch,
      putR2Object: async (key, bytes) => {
        r2Objects.set(key, new TextDecoder().decode(bytes));
      },
    });

    const preview = await broker.deployPreviewBuild({
      actorUserId: ACTOR_ID,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      release,
      claimedRoutes: ['/', '/products/:slug'],
      supabase: mockSupabase,
    });
    expect(preview.namespace).toBe('baci-storefront-preview');
    expect(preview.previewOrigin).toMatch(
      /^https:\/\/orbit-gadgets--[a-f0-9]{12}\.baci-preview\.com$/
    );
    expect(r2Objects.has(preview.routingKey)).toBe(true);

    const published = await broker.promoteConfirmedRelease({
      action: 'publish',
      actorUserId: ACTOR_ID,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      customDomain: 'orbit.example',
      edgeSwitchedAt: '2026-12-06T00:00:00Z',
      release,
      claimedRoutes: ['/', '/products/:slug'],
      supabase: mockSupabase,
    });
    expect(published.namespace).toBe('baci-storefront-prod');
    expect(published.routingKeys).toEqual([
      'routing/slugs/orbit-gadgets.json',
      'routing/domains/orbit.example.json',
    ]);

    await broker.promoteConfirmedRelease({
      action: 'rollback',
      actorUserId: ACTOR_ID,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      release,
      claimedRoutes: ['/'],
      supabase: mockSupabase,
    });

    expect(auditActions).toEqual([
      'storefront_worker_preview_deploy',
      'storefront_worker_prod_deploy',
      'storefront_worker_rollback',
    ]);
  });
});
