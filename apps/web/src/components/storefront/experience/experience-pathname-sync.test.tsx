import { render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pathnameState = vi.hoisted(() => ({
  pending: null as Promise<never> | null,
  value: '/acme/collections/deals',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => {
    if (pathnameState.pending) {
      throw pathnameState.pending;
    }
    return pathnameState.value;
  },
}));

import { ExperiencePathnameSync } from './experience-pathname-sync';

describe('ExperiencePathnameSync', () => {
  beforeEach(() => {
    pathnameState.pending = null;
    pathnameState.value = '/acme/collections/deals';
  });

  it('reports resolved pathname and isolates Suspense when usePathname suspends', () => {
    const onPathnameChange = vi.fn();

    render(<ExperiencePathnameSync onPathnameChange={onPathnameChange} />);
    expect(onPathnameChange).toHaveBeenCalledWith('/acme/collections/deals');

    pathnameState.pending = new Promise<never>(() => undefined);
    render(
      <div>
        <span>Route shell child</span>
        <Suspense fallback={null}>
          <ExperiencePathnameSync onPathnameChange={vi.fn()} />
        </Suspense>
      </div>
    );

    expect(screen.getByText('Route shell child')).toBeInTheDocument();
  });
});
