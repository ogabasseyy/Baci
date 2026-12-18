import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExperienceBoundaryData } from '@/lib/experience/storefront-runtime';

const mocks = vi.hoisted(() => ({
  pathname: '/acme',
  push: vi.fn(),
  refresh: vi.fn(),
  warn: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: mocks.warn, error: vi.fn() },
}));

vi.mock('@/hooks/cart/cart-context', () => ({
  useCartSafe: () => null,
}));

vi.mock('@/components/storefront/experience/experience-host-runtime', () => ({
  createPublishedExperienceHost: () => ({
    host: {},
    isActive: vi.fn(async () => true),
  }),
}));

vi.mock('@/components/storefront/experience/ExperienceFrame', () => ({
  ExperienceFrame: ({ launch }: { launch: { instanceId: string } }) => (
    <div data-instance-id={launch.instanceId} data-testid="experience-frame" />
  ),
}));

const boundaryData = {
  title: 'Acme Store',
  canonicalUrl: 'https://shop.example.com/acme',
  manifest: {
    buildDigest: 'b',
    policyRevision: 'p',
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

function StatefulChild() {
  const [value, setValue] = useState('');
  return (
    <input
      aria-label="Customer name"
      value={value}
      onChange={(event) => setValue(event.target.value)}
    />
  );
}

describe('LazyExperienceShell', () => {
  beforeEach(() => {
    mocks.pathname = '/acme';
    mocks.warn.mockClear();
    vi.resetModules();
  });

  it('preserves child DOM node identity and local state when ExperienceShellRuntime finishes loading', async () => {
    vi.doMock(
      '@/components/storefront/experience/ExperienceShellRuntime',
      () => ({
        ExperienceShellRuntime: ({
          merchantSlug,
        }: {
          merchantSlug: string;
        }) => (
          <div
            data-merchant-slug={merchantSlug}
            data-testid="experience-shell"
          />
        ),
      })
    );
    const { LazyExperienceShell } = await import('./lazy-experience-shell');

    render(
      <LazyExperienceShell merchantSlug="acme">
        <StatefulChild />
      </LazyExperienceShell>
    );

    const inputBeforeLoad = screen.getByLabelText('Customer name');
    fireEvent.change(inputBeforeLoad, { target: { value: 'Ada Lovelace' } });
    expect(inputBeforeLoad).toHaveValue('Ada Lovelace');

    await waitFor(() => {
      expect(screen.getByTestId('experience-shell')).toHaveAttribute(
        'data-merchant-slug',
        'acme'
      );
    });

    const inputAfterLoad = screen.getByLabelText('Customer name');
    expect(inputAfterLoad).toBe(inputBeforeLoad);
    expect(inputAfterLoad).toHaveValue('Ada Lovelace');
  });

  it('reveals catalog fallback on chunk failure and reactivates real ExperienceShellRuntime after online retry', async () => {
    vi.doMock(
      '@/components/storefront/experience/ExperienceShellRuntime',
      () => {
        throw new Error('chunk load failed');
      }
    );
    const { ExperienceRouteBoundary } = await import(
      '@/components/storefront/experience/ExperienceRouteBoundary'
    );
    const { LazyExperienceShell } = await import('./lazy-experience-shell');

    render(
      <LazyExperienceShell merchantSlug="acme">
        <ExperienceRouteBoundary
          data={boundaryData}
          fallback={<main>Catalog fallback content</main>}
        />
      </LazyExperienceShell>
    );

    await waitFor(() => {
      expect(mocks.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Failed to load ExperienceShellRuntime chunk',
          merchantSlug: 'acme',
          attempt: 1,
        })
      );
    });
    expect(screen.queryByTestId('experience-frame')).not.toBeInTheDocument();
    expect(screen.getByText('Catalog fallback content')).toBeVisible();
    expect(
      screen
        .getByText('Catalog fallback content')
        .closest('[data-experience-pending]')
    ).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();

    // Unmock so the online retry loads the REAL ExperienceShellRuntime and
    // verifies the reset controller reactivates the same launch instance.
    vi.doUnmock('@/components/storefront/experience/ExperienceShellRuntime');

    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('experience-frame')).toHaveAttribute(
        'data-instance-id',
        'inst-1'
      );
    });
  });
});
