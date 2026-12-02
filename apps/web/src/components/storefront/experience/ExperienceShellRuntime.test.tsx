import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExperienceBoundaryData } from '@/lib/experience/storefront-runtime';

const mocks = vi.hoisted(() => ({
  pathname: '/acme',
  push: vi.fn(),
  dispose: vi.fn(),
  start: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => mocks.pathname,
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/hooks/cart/cart-context', () => ({
  useCartSafe: () => null,
}));

vi.mock('./experience-host-runtime', () => ({
  createPublishedExperienceHost: () => ({
    host: {},
    isActive: vi.fn(async () => true),
    start: mocks.start,
    dispose: mocks.dispose,
  }),
}));

vi.mock('./ExperienceFrame', () => ({
  ExperienceFrame: ({ launch }: { launch: { instanceId: string } }) => (
    <div data-instance-id={launch.instanceId} data-testid="experience-frame" />
  ),
}));

import { ExperienceShellRuntime } from './ExperienceShellRuntime';
import { createExperienceShellController } from './experience-shell-controller';

const boundaryData = {
  title: 'Acme Store',
  canonicalUrl: 'https://shop.example.com/acme',
  manifest: {
    buildDigest: 'digest-1',
    policyRevision: 'rev-1',
    routes: [{ path: '/', view: 'home' }],
  },
  launch: {
    instanceId: 'inst-1',
    canonicalBase: 'https://shop.example.com/acme',
  },
  bootstrap: {
    route: { epoch: 1, canonicalPath: '/acme' },
    catalog: { products: [] },
  },
} as unknown as ExperienceBoundaryData;

describe('ExperienceShellRuntime', () => {
  beforeEach(() => {
    mocks.pathname = '/acme';
    mocks.push.mockClear();
    mocks.start.mockClear();
    mocks.dispose.mockClear();
  });

  it('renders ExperienceFrame when the controller activates and hides it on checkout routes', () => {
    const controller = createExperienceShellController();
    const { rerender, unmount } = render(
      <ExperienceShellRuntime controller={controller} merchantSlug="acme" />
    );

    expect(mocks.start).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('experience-frame')).not.toBeInTheDocument();

    act(() => {
      controller.activate('lease-1', boundaryData);
    });

    expect(screen.getByTestId('experience-frame')).toHaveAttribute(
      'data-instance-id',
      'inst-1'
    );

    mocks.pathname = '/acme/checkout';
    rerender(
      <ExperienceShellRuntime controller={controller} merchantSlug="acme" />
    );

    expect(screen.queryByTestId('experience-frame')).not.toBeInTheDocument();

    unmount();
    expect(mocks.dispose).toHaveBeenCalledOnce();
  });
});
