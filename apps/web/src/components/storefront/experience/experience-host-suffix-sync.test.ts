import { describe, expect, it, vi } from 'vitest';
import { createPublishedExperienceHost } from './experience-host-runtime';
import { createExperienceShellController } from './experience-shell-controller';

describe('experience-host-suffix-sync', () => {
  it('synchronizes query and hash popstate history changes back into the controller and frame subscribers', async () => {
    const controller = createExperienceShellController();
    const data = {
      manifest: {
        buildDigest: 'a'.repeat(64),
        policyRevision: 'p',
        routes: [{ path: '/collections/[handle]', view: 'collection' }],
      },
      launch: {
        instanceId: 'popstate-test',
        canonicalBase: `${window.location.origin}/qa1`,
      },
      bootstrap: {
        route: {
          epoch: 1,
          routeId: 'collection',
          params: { handle: 'phones' },
          canonicalPath: '/collections/phones',
          publicDataRevision: 'r1',
        },
        catalog: { revision: 'r1', products: [] },
      },
    };
    window.history.replaceState(null, '', '/qa1/collections/phones');
    controller.activate('collection', data as never);

    const emittedRoutes: Array<{ epoch: number; canonicalPath: string }> = [];
    const push = vi.fn((href: string) => {
      window.history.pushState(null, '', href);
    });
    const runtime = createPublishedExperienceHost({
      controller,
      live: { current: { cart: null, router: { refresh: vi.fn(), push } } },
      merchantSlug: 'qa1',
      present: vi.fn(),
    });
    const unsub = runtime.host.subscribe((route) => {
      emittedRoutes.push({
        epoch: route.epoch,
        canonicalPath: route.canonicalPath,
      });
    });

    try {
      await expect(
        runtime.host.navigate('/collections/phones?brand=Apple#specs')
      ).resolves.toMatchObject({
        epoch: 2,
        canonicalPath: '/collections/phones?brand=Apple#specs',
      });

      // Simulate browser Back returning to the unsuffixed collection entry without changing usePathname()
      window.history.replaceState(null, '', '/qa1/collections/phones');
      window.dispatchEvent(new PopStateEvent('popstate'));

      expect(controller.getSnapshot()?.data.bootstrap.route).toMatchObject({
        epoch: 3,
        canonicalPath: '/collections/phones',
      });
      expect(emittedRoutes.at(-1)).toEqual({
        epoch: 3,
        canonicalPath: '/collections/phones',
      });

      // Simulate browser Forward restoring ?brand=Apple#specs
      window.history.replaceState(
        null,
        '',
        '/qa1/collections/phones?brand=Apple#specs'
      );
      window.dispatchEvent(new PopStateEvent('popstate'));

      expect(controller.getSnapshot()?.data.bootstrap.route).toMatchObject({
        epoch: 4,
        canonicalPath: '/collections/phones?brand=Apple#specs',
      });
      expect(emittedRoutes.at(-1)).toEqual({
        epoch: 4,
        canonicalPath: '/collections/phones?brand=Apple#specs',
      });
    } finally {
      unsub();
      runtime.dispose();
      window.history.replaceState(null, '', '/');
    }
  });
});
