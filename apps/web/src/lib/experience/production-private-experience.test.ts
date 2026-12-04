// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { fixture } from './production-integration.test-support';
import { createProductionPrivateExperience } from './production-private-experience';

it('admits only exact pilot pairs and rechecks enrollment after the owner slug read', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baci-production-enrolled-'));
  const { settings, runnerFetch } = fixture(directory);
  let enrolled = { actorUserId: 'new-owner', merchantId: 'new-store' };
  const canonicalBase = vi.fn(settings.canonicalBase);
  const runtime = createProductionPrivateExperience(
    { ...settings, canonicalBase },
    {
      ownerId: 'existing-owner',
      merchantId: 'existing-store',
      readEnrolledTarget: async () => enrolled,
    }
  );
  try {
    const assert = runtime.owner.assertPreviewScope;
    if (!assert) throw Error('Pilot owner scope missing');
    await expect(
      assert('existing-store', 'existing-owner')
    ).resolves.toBeUndefined();
    await expect(assert('new-store', 'new-owner')).resolves.toBeUndefined();
    await expect(assert('existing-store', 'new-owner')).rejects.toThrow(
      'NOT_FOUND'
    );

    const started = Promise.withResolvers<void>();
    const slug = Promise.withResolvers<{
      data: { slug: string };
      error: null;
    }>();
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle() {
        started.resolve();
        return slug.promise;
      },
    };
    const preview = runtime.owner.createPreviewLaunch(
      {
        merchantId: 'new-store',
        requestOrigin: settings.hostOrigin,
        supabase: {
          auth: {
            getUser: async () => ({
              data: { user: { id: 'new-owner' } },
              error: null,
            }),
          },
          rpc: vi.fn().mockResolvedValue({ data: true, error: null }),
          from: () => query,
        } as never,
      },
      { buildId: 'build' }
    );
    await started.promise;
    enrolled = { actorUserId: 'next-owner', merchantId: 'next-store' };
    slug.resolve({ data: { slug: 'pilot-store' }, error: null });
    await expect(preview).rejects.toThrow('NOT_FOUND');
    expect(canonicalBase).not.toHaveBeenCalled();
    expect(runnerFetch).not.toHaveBeenCalled();
  } finally {
    runtime.dispose();
    rmSync(directory, { recursive: true, force: true });
  }
});
