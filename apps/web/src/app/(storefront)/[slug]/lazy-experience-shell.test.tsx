import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  warn: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: mocks.warn, error: vi.fn() },
}));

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
    mocks.warn.mockClear();
    vi.resetModules();
  });

  it('preserves child DOM node identity and local state when ExperienceShell finishes loading', async () => {
    vi.doMock('@/components/storefront/experience/ExperienceShell', () => ({
      ExperienceShellRuntime: ({ merchantSlug }: { merchantSlug: string }) => (
        <div data-merchant-slug={merchantSlug} data-testid="experience-shell" />
      ),
    }));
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

  it('reveals the real ExperienceRouteBoundary catalog fallback on chunk failure and retries online', async () => {
    vi.doMock('@/components/storefront/experience/ExperienceShell', () => {
      throw new Error('chunk load failed');
    });
    const { ExperienceRouteBoundary } = await import(
      '@/components/storefront/experience/ExperienceRouteBoundary'
    );
    const { LazyExperienceShell } = await import('./lazy-experience-shell');
    const boundaryData = {
      manifest: { buildDigest: 'b', policyRevision: 'p' },
      launch: { instanceId: 'i' },
      bootstrap: { route: { epoch: 1 } },
    };

    render(
      <LazyExperienceShell merchantSlug="acme">
        <ExperienceRouteBoundary
          data={boundaryData as never}
          fallback={<main>Catalog fallback content</main>}
        />
      </LazyExperienceShell>
    );

    await waitFor(() => {
      expect(mocks.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Failed to load ExperienceShell chunk',
          merchantSlug: 'acme',
          attempt: 1,
        })
      );
    });
    expect(screen.queryByTestId('experience-shell')).not.toBeInTheDocument();
    expect(screen.getByText('Catalog fallback content')).toBeVisible();
    expect(
      screen
        .getByText('Catalog fallback content')
        .closest('[data-experience-pending]')
    ).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();

    // Subsequent online event retries loading the chunk once the failure clears.
    vi.doMock('@/components/storefront/experience/ExperienceShell', () => ({
      ExperienceShellRuntime: ({ merchantSlug }: { merchantSlug: string }) => (
        <div data-merchant-slug={merchantSlug} data-testid="experience-shell" />
      ),
    }));

    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('experience-shell')).toHaveAttribute(
        'data-merchant-slug',
        'acme'
      );
    });
  });
});
