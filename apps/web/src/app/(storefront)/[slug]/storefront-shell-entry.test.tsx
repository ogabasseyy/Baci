import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Suspense } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STOREFRONT_APPEARANCE } from '@/components/storefront/storefront-appearance';
import { StorefrontClientShell } from './storefront-shell-entry';

interface ShellProps {
  children: ReactNode;
  dynamicSlot: ReactNode;
  experienceRuntimeEnabled?: boolean;
  fallbackAppearance: typeof DEFAULT_STOREFRONT_APPEARANCE;
  headerSlot: ReactNode;
}

const shellSpy = vi.fn<(props: ShellProps) => void>();

vi.mock('./storefront-client-shell', () => ({
  StorefrontClientShell: (props: ShellProps) => {
    shellSpy(props);
    return (
      <div
        data-testid="resolved-storefront-shell"
        data-experience-enabled={String(props.experienceRuntimeEnabled)}
        data-variant={props.fallbackAppearance.variant}
      >
        {props.headerSlot}
        {props.dynamicSlot}
        {props.children}
      </div>
    );
  },
}));

describe('storefront-shell-entry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lazy-loads StorefrontClientShell and forwards layout slots and props', async () => {
    render(
      <Suspense fallback={<div data-testid="loading">Loading shell</div>}>
        <StorefrontClientShell
          dynamicSlot={<div data-testid="dynamic-slot">Dynamic</div>}
          experienceRuntimeEnabled
          fallbackAppearance={DEFAULT_STOREFRONT_APPEARANCE}
          headerSlot={<header data-testid="header-slot">Header</header>}
        >
          <main data-testid="route-children">Body</main>
        </StorefrontClientShell>
      </Suspense>
    );

    await waitFor(() => {
      expect(
        screen.getByTestId('resolved-storefront-shell')
      ).toBeInTheDocument();
    });

    expect(shellSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('resolved-storefront-shell')).toHaveAttribute(
      'data-experience-enabled',
      'true'
    );
    expect(screen.getByTestId('header-slot')).toHaveTextContent('Header');
    expect(screen.getByTestId('dynamic-slot')).toHaveTextContent('Dynamic');
    expect(screen.getByTestId('route-children')).toHaveTextContent('Body');
  });
});
