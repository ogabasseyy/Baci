import { render, screen, waitFor } from '@testing-library/react';
import { type ReactNode, Suspense } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DeferredExperienceShell } from './deferred-experience-shell';

vi.mock('./ExperienceShell', () => ({
  ExperienceShell: ({
    children,
    merchantSlug,
  }: {
    children: ReactNode;
    merchantSlug: string;
  }) => (
    <div data-testid="experience-shell" data-merchant-slug={merchantSlug}>
      {children}
    </div>
  ),
}));

describe('DeferredExperienceShell', () => {
  it('lazy-loads ExperienceShell and forwards merchantSlug and children', async () => {
    render(
      <Suspense fallback={<div data-testid="shell-fallback">Loading</div>}>
        <DeferredExperienceShell merchantSlug="ogabassey">
          <main data-testid="shell-child">Storefront</main>
        </DeferredExperienceShell>
      </Suspense>
    );

    await waitFor(() => {
      expect(screen.getByTestId('experience-shell')).toBeInTheDocument();
    });

    expect(screen.getByTestId('experience-shell')).toHaveAttribute(
      'data-merchant-slug',
      'ogabassey'
    );
    expect(screen.getByTestId('shell-child')).toHaveTextContent('Storefront');
  });
});
