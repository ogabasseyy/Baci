import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolveShell: null as (() => void) | null,
  rejectImport: false,
}));

vi.mock('@/components/storefront/experience/ExperienceShell', () => {
  if (mocks.rejectImport) {
    throw new Error('chunk load failed');
  }
  return {
    ExperienceShell: ({
      children,
      merchantSlug,
    }: {
      children: ReactNode;
      merchantSlug: string;
    }) => (
      <div data-merchant-slug={merchantSlug} data-testid="experience-shell">
        {children}
      </div>
    ),
  };
});

describe('LazyExperienceShell', () => {
  beforeEach(() => {
    mocks.resolveShell = null;
    mocks.rejectImport = false;
    vi.resetModules();
  });

  it('renders children immediately without suspending and upgrades to ExperienceShell once loaded', async () => {
    const { LazyExperienceShell } = await import('./lazy-experience-shell');

    render(
      <LazyExperienceShell merchantSlug="acme">
        <main>Static storefront shell</main>
      </LazyExperienceShell>
    );

    // Children are painted synchronously before the dynamic import resolves.
    expect(screen.getByText('Static storefront shell')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('experience-shell')).toHaveAttribute(
        'data-merchant-slug',
        'acme'
      );
    });
    expect(screen.getByText('Static storefront shell')).toBeInTheDocument();
  });

  it('keeps children rendered if the ExperienceShell chunk fails to load', async () => {
    mocks.rejectImport = true;
    const { LazyExperienceShell } = await import('./lazy-experience-shell');

    render(
      <LazyExperienceShell merchantSlug="acme">
        <main>Static storefront fallback</main>
      </LazyExperienceShell>
    );

    expect(screen.getByText('Static storefront fallback')).toBeInTheDocument();
    await Promise.resolve();
    expect(screen.queryByTestId('experience-shell')).not.toBeInTheDocument();
    expect(screen.getByText('Static storefront fallback')).toBeInTheDocument();
  });
});
