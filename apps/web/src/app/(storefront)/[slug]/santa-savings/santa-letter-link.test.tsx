import { render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => ({ core: vi.fn(), utility: vi.fn() }));
vi.mock('@/app/(storefront)/storefront-core.css', () => {
  loaded.core();
  return {};
});
vi.mock('@/app/(storefront)/storefront-utility.css', () => {
  loaded.utility();
  return {};
});
const { SantaLetterLink } = await import('./santa-letter-link');

it('loads the storefront theme and utilities on a direct visit', () => {
  expect(loaded.core).toHaveBeenCalledOnce();
  expect(loaded.utility).toHaveBeenCalledOnce();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function simulate(
  agent = 'iPhone',
  visibility: DocumentVisibilityState = 'visible'
) {
  const assign = vi.fn();
  vi.stubGlobal(
    'window',
    Object.create(window, { location: { value: { assign } } })
  );
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility);
  return assign;
}

it.each([
  'Android',
  'iPhone',
  'iPad',
])('tries the app exactly once on %s', (agent) => {
  const assign = simulate(agent);
  render(
    <StrictMode>
      <SantaLetterLink attribution={undefined} />
    </StrictMode>
  );
  expect(assign).toHaveBeenCalledTimes(1);
  expect(assign).toHaveBeenCalledWith('ogabassey://santa?intent=letter');
});
it('keeps an explicit, themed app link if a mail browser blocks launch', () => {
  const assign = simulate();
  assign.mockImplementation(() => {
    throw new Error('Navigation blocked');
  });
  render(<SantaLetterLink attribution={undefined} />);
  const link = screen.getByRole('link', { name: 'Write my letter to Santa' });
  expect(assign).toHaveBeenCalledOnce();
  expect(link).toHaveAttribute('href', 'ogabassey://santa?intent=letter');
  expect(link).toHaveClass('bg-store-primary', 'text-store-primary-text');
});
it('does not interrupt a desktop reader', () => {
  const assign = simulate('Desktop');
  render(<SantaLetterLink attribution={undefined} />);
  expect(assign).not.toHaveBeenCalled();
});
it('avoids launching from a hidden tab', () => {
  const assign = simulate('iPhone', 'hidden');
  render(<SantaLetterLink attribution={undefined} />);
  expect(assign).not.toHaveBeenCalled();
});
