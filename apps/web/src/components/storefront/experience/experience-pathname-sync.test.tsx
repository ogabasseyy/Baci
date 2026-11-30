import { render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pathnameState = vi.hoisted(() => ({
  pending: null as Promise<never> | null,
  value: '/acme/collections/deals',
  search: '',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => {
    if (pathnameState.pending) {
      throw pathnameState.pending;
    }
    return pathnameState.value;
  },
  useSearchParams: () => new URLSearchParams(pathnameState.search),
}));

import { ExperiencePathnameSync } from './experience-pathname-sync';

describe('ExperiencePathnameSync', () => {
  beforeEach(() => {
    pathnameState.pending = null;
    pathnameState.value = '/acme/collections/deals';
    pathnameState.search = '';
  });

  it('reports resolved pathname, observes search-only changes, and isolates Suspense when usePathname suspends', () => {
    const onPathnameChange = vi.fn();
    const onLocationChange = vi.fn();

    const { rerender } = render(
      <ExperiencePathnameSync
        onPathnameChange={onPathnameChange}
        onLocationChange={onLocationChange}
      />
    );
    expect(onPathnameChange).toHaveBeenCalledWith('/acme/collections/deals');
    expect(onLocationChange).toHaveBeenCalledTimes(1);

    pathnameState.search = 'brand=Apple&sort=price';
    rerender(
      <ExperiencePathnameSync
        onPathnameChange={onPathnameChange}
        onLocationChange={onLocationChange}
      />
    );
    expect(onLocationChange).toHaveBeenCalledTimes(2);
    expect(onLocationChange).toHaveBeenLastCalledWith('brand=Apple&sort=price');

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
