// @vitest-environment jsdom

import { renderHook, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductGridInteractionBindingsValue } from './ProductGridInteractionBindings';
import { useHomeProductGridInteractions } from './use-home-product-grid-interactions';

const mockUseDeferredActivation = vi.fn();
const mockCaptureFocusBeforeSwap = vi.fn();

vi.mock('./deferred-shell-feature', () => ({
  useDeferredActivation: (...args: unknown[]) =>
    mockUseDeferredActivation(...args),
}));

vi.mock('./use-activation-focus-restore', () => ({
  useActivationFocusRestore: () => ({
    capture: mockCaptureFocusBeforeSwap,
  }),
}));

const DummyBindings = ({
  children,
}: {
  children: (bindings: ProductGridInteractionBindingsValue) => React.ReactNode;
}) => children({} as ProductGridInteractionBindingsValue);

const DummyCard = () => null;

describe('useHomeProductGridInteractions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps modules unloaded until grid interaction activates', () => {
    mockUseDeferredActivation.mockReturnValue(false);
    const loadInteractionBindings = vi.fn();
    const loadInteractiveCard = vi.fn();
    const gridRef = createRef<HTMLElement | null>();

    const { result } = renderHook(() =>
      useHomeProductGridInteractions({
        gridRef,
        loadInteractionBindings,
        loadInteractiveCard,
      })
    );

    expect(result.current.InteractionBindings).toBeNull();
    expect(result.current.InteractiveCard).toBeNull();
    expect(loadInteractionBindings).not.toHaveBeenCalled();
    expect(loadInteractiveCard).not.toHaveBeenCalled();
  });

  it('loads bindings and card modules on activation and captures focus before swapping', async () => {
    mockUseDeferredActivation.mockReturnValue(true);
    const loadInteractionBindings = vi.fn().mockResolvedValue({
      ProductGridInteractionBindings: DummyBindings,
    });
    const loadInteractiveCard = vi.fn().mockResolvedValue({
      ProductGridItem: DummyCard,
    });
    const gridRef = createRef<HTMLElement | null>();

    const { result } = renderHook(() =>
      useHomeProductGridInteractions({
        gridRef,
        loadInteractionBindings,
        loadInteractiveCard,
      })
    );

    await waitFor(() => {
      expect(result.current.InteractionBindings).toBe(DummyBindings);
      expect(result.current.InteractiveCard).toBe(DummyCard);
    });
    expect(mockCaptureFocusBeforeSwap).toHaveBeenCalledTimes(1);
  });

  it('ignores resolved modules after unmount', async () => {
    mockUseDeferredActivation.mockReturnValue(true);
    let resolveBindings!: (value: {
      ProductGridInteractionBindings: typeof DummyBindings;
    }) => void;
    const loadInteractionBindings = vi.fn(
      () =>
        new Promise<{
          ProductGridInteractionBindings: typeof DummyBindings;
        }>((resolve) => {
          resolveBindings = resolve;
        })
    );
    const loadInteractiveCard = vi.fn().mockResolvedValue({
      ProductGridItem: DummyCard,
    });
    const gridRef = createRef<HTMLElement | null>();

    const { unmount } = renderHook(() =>
      useHomeProductGridInteractions({
        gridRef,
        loadInteractionBindings,
        loadInteractiveCard,
      })
    );

    unmount();
    resolveBindings({ ProductGridInteractionBindings: DummyBindings });
    await Promise.resolve();

    expect(mockCaptureFocusBeforeSwap).not.toHaveBeenCalled();
  });
});
