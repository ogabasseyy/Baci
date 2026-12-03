import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const navigationState = vi.hoisted(() => ({
  pending: null as Promise<never> | null,
  value: '/acme/collections/phones',
}));

vi.mock('next/dynamic', async () => {
  const { createLazyDynamicMock } = await import(
    '@/components/storefront/lazy-dynamic-mock.test-support'
  );
  return createLazyDynamicMock();
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => {
    if (navigationState.pending) {
      throw navigationState.pending;
    }
    return navigationState.value;
  },
}));
vi.mock('@/hooks/cart/cart-context', () => ({ useCartSafe: () => null }));
vi.mock('@/components/storefront/experience/experience-host-runtime', () => ({
  createPublishedExperienceHost: () => ({
    host: {},
    isActive: vi.fn(async () => false),
  }),
}));
vi.mock('@/components/storefront/experience/ExperienceFrame', () => ({
  ExperienceFrame: () => null,
}));

import { StorefrontRouteChromeBody } from './storefront-route-chrome-body';

describe('StorefrontRouteChromeBody ExperienceShell Suspense boundary', () => {
  beforeEach(() => {
    navigationState.pending = new Promise<never>(() => undefined);
  });

  it('keeps route children rendered under real ExperienceShell when usePathname suspends', async () => {
    render(
      <StorefrontRouteChromeBody
        bridgeState={null}
        dynamicSlot={null}
        experienceRuntimeEnabled
        headerSlot={<div>Storefront header</div>}
        shellSnapshot={null}
      >
        <section>Collections static shell</section>
      </StorefrontRouteChromeBody>
    );

    // Children commit immediately without waiting for ExperienceShell to load.
    expect(screen.getByText('Collections static shell')).toBeInTheDocument();
    expect(screen.getByText('Storefront header')).toBeInTheDocument();

    // Flush the dynamic import of real ExperienceShell and verify children stay mounted.
    await Promise.resolve();
    expect(screen.getByText('Collections static shell')).toBeInTheDocument();
    expect(screen.getByText('Storefront header')).toBeInTheDocument();
  });
});
