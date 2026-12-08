import { describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import { createBrandColorHandlers, saveBrandColors } from './save-brand-colors';

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));

describe('saveBrandColors', () => {
  it('optimistically updates merchant colors, persists them, refreshes baseline, and clears dirty state', async () => {
    let merchantState = {
      id: 'merchant-1',
      brand_colors: {
        primary: '#000000',
        background: '#ffffff',
        accent: '#ff0000',
      },
    } as CachedMerchant;
    const setMerchantState = vi.fn((updater) => {
      merchantState =
        typeof updater === 'function' ? updater(merchantState) : updater;
    });
    const setIsDirty = vi.fn();
    const updateMerchant = vi.fn().mockResolvedValue(undefined);
    const refreshProfileBaseline = vi.fn().mockResolvedValue(undefined);
    const toast = vi.fn();
    const nextColors = {
      primary: '#111111',
      background: '#fafafa',
      accent: '#2563eb',
    };

    await saveBrandColors({
      colors: nextColors,
      merchantId: 'merchant-1',
      updateMerchant,
      refreshProfileBaseline,
      setMerchantState,
      setIsDirty,
      startTransition: (fn) => fn(),
      toast,
    });

    expect(merchantState.brand_colors).toEqual(nextColors);
    expect(updateMerchant).toHaveBeenCalledWith(
      { brand_colors: nextColors },
      { merchantId: 'merchant-1', skipReload: true }
    );
    expect(refreshProfileBaseline).toHaveBeenCalledWith('merchant-1');
    expect(setIsDirty).toHaveBeenNthCalledWith(1, true);
    expect(setIsDirty).toHaveBeenNthCalledWith(2, false);
    expect(toast).not.toHaveBeenCalled();
  });

  it('shows a destructive toast and keeps dirty state when updateMerchant fails', async () => {
    const setMerchantState = vi.fn();
    const setIsDirty = vi.fn();
    const updateMerchant = vi.fn().mockRejectedValue(new Error('network down'));
    const refreshProfileBaseline = vi.fn();
    const toast = vi.fn();

    await saveBrandColors({
      colors: { primary: '#111111', background: '#ffffff', accent: '#2563eb' },
      merchantId: 'merchant-1',
      updateMerchant,
      refreshProfileBaseline,
      setMerchantState,
      setIsDirty,
      startTransition: (fn) => fn(),
      toast,
    });

    expect(refreshProfileBaseline).not.toHaveBeenCalled();
    expect(setIsDirty).toHaveBeenCalledTimes(1);
    expect(setIsDirty).toHaveBeenCalledWith(true);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Color Update Failed',
        variant: 'destructive',
      })
    );
  });
});

describe('createBrandColorHandlers', () => {
  it('updates a single role and shuffles colors when brandColors exist', async () => {
    const updateMerchant = vi.fn().mockResolvedValue(undefined);
    const refreshProfileBaseline = vi.fn().mockResolvedValue(undefined);
    const handlers = createBrandColorHandlers({
      brandColors: {
        primary: '#111111',
        background: '#ffffff',
        accent: '#ff0000',
      },
      merchantId: 'merchant-1',
      updateMerchant,
      refreshProfileBaseline,
      setMerchantState: vi.fn(),
      setIsDirty: vi.fn(),
      startTransition: (fn) => fn(),
      toast: vi.fn(),
    });

    handlers.handleColorChange('accent', '#00ff00');
    handlers.handleShuffleColors();
    await Promise.resolve();

    expect(updateMerchant).toHaveBeenNthCalledWith(
      1,
      {
        brand_colors: {
          primary: '#111111',
          background: '#ffffff',
          accent: '#00ff00',
        },
      },
      { merchantId: 'merchant-1', skipReload: true }
    );
    expect(updateMerchant).toHaveBeenNthCalledWith(
      2,
      {
        brand_colors: {
          primary: '#ff0000',
          background: '#111111',
          accent: '#ffffff',
        },
      },
      { merchantId: 'merchant-1', skipReload: true }
    );
  });

  it('no-ops when brandColors are absent', () => {
    const updateMerchant = vi.fn();
    const handlers = createBrandColorHandlers({
      brandColors: null,
      merchantId: 'merchant-1',
      updateMerchant,
      refreshProfileBaseline: vi.fn(),
      setMerchantState: vi.fn(),
      setIsDirty: vi.fn(),
      startTransition: (fn) => fn(),
      toast: vi.fn(),
    });

    handlers.handleColorChange('primary', '#123456');
    handlers.handleShuffleColors();

    expect(updateMerchant).not.toHaveBeenCalled();
  });
});
