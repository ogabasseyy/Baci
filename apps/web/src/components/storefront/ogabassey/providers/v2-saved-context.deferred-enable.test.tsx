import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '../types';
import { V2SavedProvider, useV2Saved } from './v2-saved-context';

const storedProduct: Product = {
  id: 'stored-1',
  name: 'Galaxy S24',
  price: '₦900,000',
  image: '/s24.jpg',
  category: 'Smartphones',
  slug: 'galaxy-s24',
  categories: { id: 'cat-1', name: 'Smartphones', slug: 'smartphones' },
  rating: 4.8,
  description: 'Stored phone',
  condition: 'New',
};

const earlyToggleProduct: Product = {
  ...storedProduct,
  id: 'early-2',
  name: 'Pixel 9',
  slug: 'pixel-9',
  description: 'Clicked before tenant bridge resolved',
};

function Probe({ targetProduct }: { targetProduct: Product }) {
  const { isSaved, savedItems, toastState, toggleSaved } = useV2Saved();

  return (
    <div>
      <span data-testid="saved-ids">
        {savedItems.map((item) => item.id).join(',')}
      </span>
      <span data-testid="is-early-saved">
        {String(isSaved(targetProduct.id))}
      </span>
      <span data-testid="toast-msg">{toastState.message}</span>
      <button onClick={() => toggleSaved(targetProduct)} type="button">
        Toggle target
      </button>
    </div>
  );
}

describe('V2SavedProvider deferred tenant enablement', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('preserves toggles made while disabled and reconciles them with localStorage once enabled', () => {
    localStorage.setItem(
      'ogabassey_v2_saved',
      JSON.stringify([storedProduct])
    );

    const { rerender } = render(
      <V2SavedProvider enabled={false}>
        <Probe targetProduct={earlyToggleProduct} />
      </V2SavedProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Toggle target' }));
    expect(screen.getByTestId('saved-ids')).toHaveTextContent('early-2');
    expect(screen.getByTestId('toast-msg')).toHaveTextContent(
      'Added to Saved Items'
    );

    act(() => {
      rerender(
        <V2SavedProvider enabled>
          <Probe targetProduct={earlyToggleProduct} />
        </V2SavedProvider>
      );
    });

    expect(screen.getByTestId('saved-ids')).toHaveTextContent(
      'stored-1,early-2'
    );
    expect(screen.getByTestId('is-early-saved')).toHaveTextContent('true');
    expect(
      JSON.parse(localStorage.getItem('ogabassey_v2_saved') || '[]').map(
        (item: { id: string }) => item.id
      )
    ).toEqual(['stored-1', 'early-2']);
  });

  it('cancels an add-then-remove pending pair and keeps pre-existing storage items when unhydrated clicks target them', () => {
    localStorage.setItem(
      'ogabassey_v2_saved',
      JSON.stringify([storedProduct])
    );

    const { rerender } = render(
      <V2SavedProvider enabled={false}>
        <Probe targetProduct={storedProduct} />
      </V2SavedProvider>
    );

    // Unhydrated UI sees empty heart and shows "Added to Saved Items".
    fireEvent.click(screen.getByRole('button', { name: 'Toggle target' }));
    expect(screen.getByTestId('toast-msg')).toHaveTextContent(
      'Added to Saved Items'
    );

    act(() => {
      rerender(
        <V2SavedProvider enabled>
          <Probe targetProduct={storedProduct} />
        </V2SavedProvider>
      );
    });

    expect(screen.getByTestId('saved-ids')).toHaveTextContent('stored-1');
  });
});
