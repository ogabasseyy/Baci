import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { createExperienceToolDispatcher } from '@/lib/experience/tool-dispatcher';
import { lifecycleDataClient } from './data-client.test-support';
import { hash, lifecycleFixture } from './sql.test-support';

vi.mock('server-only', () => ({}));
it('discovers only the adopted source across new MCP sessions under owner RLS', async () => {
  const f = await lifecycleFixture();
  const data = await lifecycleDataClient(f);
  try {
    const identity = {
      actorUserId: f.actor,
      connectionId: f.connection,
      grantVersion: 1,
      allowedMerchantIds: [f.merchantId],
      scopes: new Set(['storefront.read', 'storefront.write'] as const),
      allowCreateStore: false,
    };
    const dispatcher = () =>
      createExperienceToolDispatcher({
        resolveUserClient: async () => data.client,
        finalizeBuild: vi.fn(),
        preview: vi.fn(),
      });
    const storefrontId = f.merchantId;
    const resume = () =>
      dispatcher()(identity, 'get_experience_capabilities', { storefrontId });
    const built = await f.build('saved');
    await f.pool.query(
      `UPDATE experience_artifacts SET manifest=manifest || '{"entry":"app.tsx"}' WHERE id=$1`,
      [built.artifact]
    );
    expect(await resume()).toMatchObject({ value: { currentDraft: null } });
    const adopted = await dispatcher()(identity, 'edit_experience', {
      operation: 'adopt-upload',
      storefrontId,
      artifactId: built.artifact,
      baseDigest: hash('saved'),
      expectedVersion: 0,
      idempotencyKey: randomUUID(),
    });
    expect(adopted).toMatchObject({ value: { conflict: false, version: 1 } });
    const linked = await data.client
      .from('experience_builds')
      .select('experience_jobs!inner(connection_id,grant_version)')
      .eq('merchant_id', storefrontId)
      .eq('id', built.id)
      .maybeSingle();
    expect(linked.error).toBeNull();
    expect(linked.data?.experience_jobs).toBeTruthy();
    await f.build('unadopted');
    expect(await resume()).toMatchObject({
      value: {
        currentDraft: {
          version: 1,
          artifactId: built.artifact,
          entry: 'app.tsx',
          baseDigest: hash('saved'),
          latestJob: { status: 'finalized', buildId: built.id },
        },
      },
    });
    await f.run('disconnect_builder_connection', [f.connection]);
    expect(await resume()).toMatchObject({ status: 'error' });
  } finally {
    await data.close();
    await f.close();
  }
});
