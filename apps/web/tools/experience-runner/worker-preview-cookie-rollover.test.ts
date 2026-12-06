import type { ExperienceManifest } from '@baci/shared/experience';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { compileExperienceWorkerRelease } from './storefront-compiler-bridge';
import { startWorkerPreviewHarness } from './worker-preview-harness';

describe('bare catalog-product- prefix remap and preview cookie rollover', () => {
  it('remaps the bare reserved catalog-product- asset ID across source/CSS and replaces stale preview cookies when a fresh query token is presented', async () => {
    const manifest: ExperienceManifest = {
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'App.tsx',
      files: [
        {
          path: 'App.tsx',
          content: `
            import './styles.css';
            export default function App() {
              return <main className="hero-bg"><img alt="Bare" src="/assets/catalog-product-" />Bare Prefix Ready</main>;
            }
          `,
        },
        {
          path: 'styles.css',
          content:
            '.hero-bg { background-image: url("/assets/catalog-product-"); }',
        },
      ],
      packages: [],
      routes: [{ path: '/', view: 'home' }],
      assets: [{ assetId: 'catalog-product-', alt: 'Bare Reserved Prefix' }],
      capabilities: ['catalog.read'],
    };

    const release = await compileExperienceWorkerRelease({
      manifest,
      merchantSlug: 'orbit-gadgets',
    });
    expect(release.clientCode).not.toContain('"/assets/catalog-product-"');
    expect(release.cssCode).not.toContain('/assets/catalog-product-")');

    const freshToken = 'preview-fresh-session-token-9999';
    const staleToken = 'preview-stale-session-token-0000';
    const anonClient = {
      rpc: async () => ({
        data: {
          merchantId: '11111111-1111-4111-8111-111111111111',
          generation: 1,
          availabilityGeneration: 1,
          title: 'Featured',
          categoryExists: true,
          products: [],
          facets: { brands: [], conditions: [], totalMatches: 0 },
        },
        error: null,
      }),
    } as unknown as SupabaseClient;

    const harness = await startWorkerPreviewHarness({
      merchantId: '11111111-1111-4111-8111-111111111111',
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-1',
      previewToken: freshToken,
      release,
      anonClient,
    });
    try {
      const rolloverRes = await harness.fetch(
        new Request(
          `https://orbit-gadgets.mybaci.store/?preview_token=${freshToken}`,
          { headers: { cookie: `baci_worker_preview=${staleToken}` } }
        )
      );
      expect(rolloverRes.status).toBe(200);
      expect(rolloverRes.headers.get('set-cookie') ?? '').toContain(
        `baci_worker_preview=${freshToken}`
      );
      expect(await rolloverRes.text()).toContain('Bare Prefix Ready');

      const invalidRollover = await harness.fetch(
        new Request(
          'https://orbit-gadgets.mybaci.store/?preview_token=wrong-token-value-1111',
          { headers: { cookie: `baci_worker_preview=${staleToken}` } }
        )
      );
      expect(invalidRollover.status).toBe(404);
      expect(invalidRollover.headers.get('set-cookie')).toBeNull();
    } finally {
      await harness.close();
    }
  });
});
