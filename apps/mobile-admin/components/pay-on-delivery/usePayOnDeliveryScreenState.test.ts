// @vitest-environment jsdom
import type {
  PayOnDeliveryManagementState,
  PayOnDeliveryRule,
} from '@baci/shared/contracts';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  alert: vi.fn(),
  deleteMobilePodRule: vi.fn(),
  fetchMobilePodState: vi.fn(),
  hapticsNotification: vi.fn(),
  invalidateQueries: vi.fn(),
  refetch: vi.fn(),
  saveMobilePodSettings: vi.fn(),
  setQueryData: vi.fn(),
  upsertMobilePodRule: vi.fn(),
  useQuery: vi.fn(),
}));

vi.mock('expo-haptics', () => ({
  NotificationFeedbackType: { Success: 'success' },
  notificationAsync: (...args: unknown[]) =>
    hoisted.hapticsNotification(...args),
}));

vi.mock('react-native', () => ({
  Alert: { alert: (...args: unknown[]) => hoisted.alert(...args) },
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: (...args: unknown[]) => hoisted.useQuery(...args),
  useQueryClient: () => ({
    setQueryData: hoisted.setQueryData,
    invalidateQueries: hoisted.invalidateQueries,
  }),
}));

vi.mock('./pod-admin-api', () => ({
  deleteMobilePodRule: (...args: unknown[]) =>
    hoisted.deleteMobilePodRule(...args),
  fetchMobilePodState: (...args: unknown[]) =>
    hoisted.fetchMobilePodState(...args),
  saveMobilePodSettings: (...args: unknown[]) =>
    hoisted.saveMobilePodSettings(...args),
  upsertMobilePodRule: (...args: unknown[]) =>
    hoisted.upsertMobilePodRule(...args),
}));

import { usePayOnDeliveryScreenState } from './usePayOnDeliveryScreenState';

const RULE_V1: PayOnDeliveryRule = {
  id: 'rule-1',
  targetType: 'brand',
  targetId: 'brand-1',
  targetLabel: 'Tecno',
  isTargetValid: true,
  effect: 'allow',
  minimumProductSubtotal: null,
  maximumProductSubtotal: null,
  active: true,
  rowVersion: 1,
  updatedAt: '2026-12-02T00:00:00Z',
};

const STATE_V1: PayOnDeliveryManagementState = {
  settings: {
    masterEnabled: true,
    currency: 'NGN',
    locationMode: 'all',
    minimumProductSubtotal: '15000.00',
    maximumProductSubtotal: '500000.00',
    settingsVersion: 2,
    activeAllowRuleCount: 1,
  },
  rules: [RULE_V1],
  locations: [],
  shippingZones: [],
  merchantCountryCode: 'NG',
};

describe('usePayOnDeliveryScreenState', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.useQuery.mockReturnValue({
      data: STATE_V1,
      isLoading: false,
      isError: false,
      refetch: hoisted.refetch,
    });
  });

  it('refetches and alerts on settings mutation conflict and validates invalid bounds locally', async () => {
    hoisted.saveMobilePodSettings.mockRejectedValueOnce(
      new Error('Version conflict')
    );

    const { result } = renderHook(() =>
      usePayOnDeliveryScreenState('merchant-1')
    );

    act(() => {
      result.current.setMinSubtotal('900000');
      result.current.setMaxSubtotal('100000');
    });
    await act(async () => {
      await result.current.handleSaveSettings();
    });
    expect(hoisted.alert).toHaveBeenCalledWith(
      'Invalid bounds',
      expect.stringMatching(/greater than or equal/i)
    );
    expect(hoisted.saveMobilePodSettings).not.toHaveBeenCalled();

    act(() => {
      result.current.setMinSubtotal('10000');
      result.current.setMaxSubtotal('500000');
    });
    await act(async () => {
      await result.current.handleSaveSettings();
    });
    expect(hoisted.refetch).toHaveBeenCalledTimes(1);
    expect(hoisted.alert).toHaveBeenCalledWith(
      'Could not save settings',
      'Version conflict'
    );
  });

  it('refreshes editingRule rowVersion when server state advances and closes editor if deleted', () => {
    let currentState = STATE_V1;
    hoisted.useQuery.mockImplementation(() => ({
      data: currentState,
      isLoading: false,
      isError: false,
      refetch: hoisted.refetch,
    }));

    const { result, rerender } = renderHook(() =>
      usePayOnDeliveryScreenState('merchant-1')
    );

    act(() => {
      result.current.openEditRule(RULE_V1);
    });
    expect(result.current.editorOpen).toBe(true);
    expect(result.current.editingRule?.rowVersion).toBe(1);

    currentState = {
      ...STATE_V1,
      rules: [{ ...RULE_V1, rowVersion: 2 }],
    };
    rerender();
    expect(result.current.editingRule?.rowVersion).toBe(2);
    expect(result.current.editorOpen).toBe(true);

    currentState = { ...STATE_V1, rules: [] };
    rerender();
    expect(result.current.editingRule).toBeNull();
    expect(result.current.editorOpen).toBe(false);
  });

  it('preserves unsaved subtotal edits when saving locations does not change saved subtotals', async () => {
    let currentState = STATE_V1;
    hoisted.useQuery.mockImplementation(() => ({
      data: currentState,
      isLoading: false,
      isError: false,
      refetch: hoisted.refetch,
    }));
    const updatedState = {
      ...STATE_V1,
      settings: {
        ...STATE_V1.settings,
        locationMode: 'selected' as const,
        settingsVersion: 2,
      },
    };
    hoisted.saveMobilePodSettings.mockResolvedValueOnce(updatedState);

    const { result, rerender } = renderHook(() =>
      usePayOnDeliveryScreenState('merchant-1')
    );

    act(() => {
      result.current.setMinSubtotal('25000');
    });
    await act(async () => {
      await result.current.handleSaveLocations({
        locationMode: 'selected',
        locations: [],
      });
    });

    currentState = updatedState;
    rerender();
    expect(result.current.minSubtotal).toBe('25000');
  });

  it('reuses an existing active all-products deny rule when invoking handleAllowAllProducts', async () => {
    const allDenyRule: PayOnDeliveryRule = {
      id: 'rule-all-deny',
      targetType: 'all',
      targetId: null,
      targetLabel: 'All products',
      isTargetValid: true,
      effect: 'deny',
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
      active: true,
      rowVersion: 4,
      updatedAt: '2026-12-02T00:00:00Z',
    };
    const stateWithAllDeny: PayOnDeliveryManagementState = {
      ...STATE_V1,
      settings: { ...STATE_V1.settings, activeAllowRuleCount: 0 },
      rules: [allDenyRule],
    };
    hoisted.useQuery.mockReturnValue({
      data: stateWithAllDeny,
      isLoading: false,
      isError: false,
      refetch: hoisted.refetch,
    });
    hoisted.upsertMobilePodRule.mockResolvedValueOnce(STATE_V1);

    const { result } = renderHook(() =>
      usePayOnDeliveryScreenState('merchant-1')
    );

    await act(async () => {
      await result.current.handleAllowAllProducts();
    });

    expect(hoisted.upsertMobilePodRule).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      expectedSettingsVersion: 2,
      ruleId: 'rule-all-deny',
      expectedRowVersion: 4,
      targetType: 'all',
      targetId: null,
      effect: 'allow',
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
      active: true,
    });
  });
});
