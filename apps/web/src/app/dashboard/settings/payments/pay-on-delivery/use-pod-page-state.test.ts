// @vitest-environment jsdom
import type {
  PayOnDeliveryManagementState,
  PayOnDeliveryRule,
} from '@baci/shared/contracts';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  fetchPodManagementState: vi.fn(),
  savePodSettings: vi.fn(),
  upsertPodRule: vi.fn(),
  deletePodRule: vi.fn(),
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mocks.toast }),
}));

vi.mock('./pod-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./pod-api')>();
  return {
    ...actual,
    fetchPodManagementState: mocks.fetchPodManagementState,
    savePodSettings: mocks.savePodSettings,
    upsertPodRule: mocks.upsertPodRule,
    deletePodRule: mocks.deletePodRule,
  };
});

import { PodApiConflictError } from './pod-api';
import { usePodPageState } from './use-pod-page-state';

const BRAND_RULE: PayOnDeliveryRule = {
  id: 'rule-brand-1',
  targetType: 'brand',
  targetId: 'brand-tecno',
  targetLabel: 'Tecno',
  isTargetValid: true,
  effect: 'allow',
  minimumProductSubtotal: '25000.00',
  maximumProductSubtotal: null,
  active: true,
  rowVersion: 2,
  updatedAt: '2026-12-03T00:00:00Z',
};

const ALLOW_ALL_WITH_BOUNDS: PayOnDeliveryRule = {
  id: 'rule-all-1',
  targetType: 'all',
  targetId: null,
  targetLabel: 'All products',
  isTargetValid: true,
  effect: 'allow',
  minimumProductSubtotal: '15000.00',
  maximumProductSubtotal: '500000.00',
  active: true,
  rowVersion: 3,
  updatedAt: '2026-12-03T00:00:00Z',
};

const BASE_STATE: PayOnDeliveryManagementState = {
  settings: {
    masterEnabled: true,
    currency: 'NGN',
    locationMode: 'all',
    minimumProductSubtotal: null,
    maximumProductSubtotal: null,
    settingsVersion: 4,
    activeAllowRuleCount: 1,
  },
  locations: [],
  shippingZones: [],
  merchantCountryCode: 'NG',
  rules: [BRAND_RULE],
};

describe('usePodPageState', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchPodManagementState.mockResolvedValue(BASE_STATE);
    mocks.savePodSettings.mockResolvedValue(BASE_STATE);
    mocks.upsertPodRule.mockResolvedValue(BASE_STATE);
    mocks.deletePodRule.mockResolvedValue({ ...BASE_STATE, rules: [] });
  });

  it('renders server-preloaded initialState immediately, silently revalidates, and skips fetch on initialError', async () => {
    const fresherState: PayOnDeliveryManagementState = {
      ...BASE_STATE,
      settings: { ...BASE_STATE.settings, settingsVersion: 9 },
    };
    mocks.fetchPodManagementState.mockResolvedValueOnce(fresherState);

    const { result: withState } = renderHook(() =>
      usePodPageState('merchant-1', { initialState: BASE_STATE })
    );
    expect(withState.current.loading).toBe(false);
    expect(withState.current.state).toEqual(BASE_STATE);
    expect(withState.current.loadError).toBeNull();

    await waitFor(() =>
      expect(withState.current.state?.settings.settingsVersion).toBe(9)
    );
    expect(withState.current.loading).toBe(false);
    expect(mocks.fetchPodManagementState).toHaveBeenCalledTimes(1);

    mocks.fetchPodManagementState.mockClear();
    const { result: withError } = renderHook(() =>
      usePodPageState('merchant-1', {
        initialState: null,
        initialError: 'Unable to load Pay on Delivery settings.',
      })
    );
    expect(withError.current.loading).toBe(false);
    expect(withError.current.state).toBeNull();
    expect(withError.current.loadError).toBe(
      'Unable to load Pay on Delivery settings.'
    );
    expect(mocks.fetchPodManagementState).not.toHaveBeenCalled();
  });

  it('loads initial state and preserves custom bounds when pausing a brand or switching off allow-all', async () => {
    const { result } = renderHook(() => usePodPageState('merchant-1'));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.state).toEqual(BASE_STATE);

    await act(async () => {
      await result.current.handleToggleBrandAllow(
        { id: 'brand-tecno', label: 'Tecno', subtitle: null, isActive: true },
        BRAND_RULE
      );
    });

    expect(mocks.upsertPodRule).toHaveBeenCalledWith(
      expect.objectContaining({
        ruleId: BRAND_RULE.id,
        minimumProductSubtotal: '25000.00',
        active: false,
      })
    );
    expect(mocks.deletePodRule).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.handleSwitchToSelectedOnly(ALLOW_ALL_WITH_BOUNDS);
    });

    expect(mocks.upsertPodRule).toHaveBeenCalledWith(
      expect.objectContaining({
        ruleId: ALLOW_ALL_WITH_BOUNDS.id,
        targetType: 'all',
        minimumProductSubtotal: '15000.00',
        maximumProductSubtotal: '500000.00',
        active: false,
      })
    );
  });

  it('reuses an active deny rule when enabling a brand chip and handles 409 conflicts by closing deleted editor rules', async () => {
    const activeDenyBrand: PayOnDeliveryRule = {
      ...BRAND_RULE,
      id: 'rule-deny-brand',
      effect: 'deny',
      minimumProductSubtotal: null,
    };
    const { result } = renderHook(() => usePodPageState('merchant-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.handleToggleBrandAllow(
        { id: 'brand-tecno', label: 'Tecno', subtitle: null, isActive: true },
        activeDenyBrand
      );
    });

    expect(mocks.upsertPodRule).toHaveBeenCalledWith(
      expect.objectContaining({
        ruleId: 'rule-deny-brand',
        effect: 'allow',
        active: true,
      })
    );

    act(() => {
      result.current.openEditor(BRAND_RULE, 'deny');
    });
    expect(result.current.editorOpen).toBe(true);
    expect(result.current.editorDefaultEffect).toBe('deny');

    mocks.upsertPodRule.mockRejectedValueOnce(
      new PodApiConflictError('Conflict', { ...BASE_STATE, rules: [] })
    );

    await act(async () => {
      await result.current.handleUpsertRule({
        ruleId: BRAND_RULE.id,
        expectedRowVersion: BRAND_RULE.rowVersion,
        targetType: 'brand',
        targetId: BRAND_RULE.targetId,
        effect: 'allow',
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        active: false,
      });
    });

    expect(result.current.editorOpen).toBe(false);
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Rule removed elsewhere' })
    );
  });
});
