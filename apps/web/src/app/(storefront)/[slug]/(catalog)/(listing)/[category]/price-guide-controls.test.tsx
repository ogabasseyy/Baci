import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PriceGuideControls } from './price-guide-controls';

afterEach(() => vi.unstubAllGlobals());

it('clears passive overlays while comparing and resets the override on exit', () => {
  const disconnect = vi.fn();
  const observe = vi.fn();
  let notify!: (entries: { isIntersecting: boolean }[]) => void;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: typeof notify) {
        notify = callback;
      }
      observe = observe;
      disconnect = disconnect;
    }
  );
  const view = render(
    <section id="compare-listed-prices">
      <PriceGuideControls />
    </section>
  );
  expect(observe).toHaveBeenCalledWith(view.container.firstElementChild);
  const control = screen.getByRole('button');
  expect(control).not.toHaveAttribute('data-reading-prices');
  act(() => notify([{ isIntersecting: true }]));
  expect(control).toHaveAttribute('data-reading-prices');
  fireEvent.click(control);
  expect(control).not.toHaveAttribute('data-reading-prices');
  expect(control).toHaveAccessibleName(/Hide/);
  act(() => notify([{ isIntersecting: false }]));
  expect(control).not.toHaveAttribute('data-reading-prices');
  act(() => notify([{ isIntersecting: false }, { isIntersecting: true }]));
  expect(control).toHaveAttribute('data-reading-prices');
  view.unmount();
  expect(disconnect).toHaveBeenCalledOnce();
});
