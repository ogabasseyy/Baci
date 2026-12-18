// @vitest-environment jsdom
import type { PayOnDeliveryRule } from '@baci/shared/contracts';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockSearchTargets = vi.fn();

vi.mock('./pod-admin-api', () => ({
  searchMobilePodTargets: (...args: unknown[]) => mockSearchTargets(...args),
}));

import { usePayOnDeliveryRuleEditorState } from './usePayOnDeliveryRuleEditorState';

describe('usePayOnDeliveryRuleEditorState', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchTargets.mockResolvedValue([
      { id: 'brand-1', label: 'Tecno', subtitle: 'Brand', isActive: true },
    ]);
  });

  it('searches selector targets when visible and submits a validated rule', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      usePayOnDeliveryRuleEditorState({
        visible: true,
        merchantId: 'merchant-1',
        editingRule: null,
        onSubmit,
      })
    );

    await waitFor(() => {
      expect(result.current.options).toEqual([
        { id: 'brand-1', label: 'Tecno', subtitle: 'Brand', isActive: true },
      ]);
    });

    // Rejects saving before a target is picked
    await act(async () => {
      await result.current.handleSave();
    });
    expect(result.current.error).toBe('Select a brand first.');
    expect(onSubmit).not.toHaveBeenCalled();

    // Rejects invalid bounds (min > max)
    act(() => {
      result.current.selectTarget({
        id: 'brand-1',
        label: 'Tecno',
        subtitle: 'Brand',
        isActive: true,
      });
      result.current.setMinSubtotal('90000');
      result.current.setMaxSubtotal('50000');
    });
    await act(async () => {
      await result.current.handleSave();
    });
    expect(result.current.error).toBe(
      'Maximum must be greater than or equal to minimum.'
    );
    expect(onSubmit).not.toHaveBeenCalled();

    // Valid bounds submit cleanly
    act(() => {
      result.current.setMinSubtotal('15000');
      result.current.setMaxSubtotal('500000');
    });
    await act(async () => {
      await result.current.handleSave();
    });
    expect(result.current.error).toBeNull();
    expect(onSubmit).toHaveBeenCalledWith({
      ruleId: null,
      expectedRowVersion: 0,
      targetType: 'brand',
      targetId: 'brand-1',
      effect: 'allow',
      minimumProductSubtotal: '15000.00',
      maximumProductSubtotal: '500000.00',
      active: true,
    });
  });

  it('hydrates from editingRule and handles selector search errors gracefully', async () => {
    mockSearchTargets.mockRejectedValueOnce(new Error('Network offline'));
    const editingRule: PayOnDeliveryRule = {
      id: 'rule-9',
      targetType: 'category',
      targetId: 'cat-1',
      targetLabel: 'Accessories',
      isTargetValid: true,
      effect: 'deny',
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
      active: false,
      rowVersion: 4,
      updatedAt: '2026-12-02T00:00:00Z',
    };
    const onSubmit = vi.fn().mockResolvedValue(undefined);

    const { result } = renderHook(() =>
      usePayOnDeliveryRuleEditorState({
        visible: true,
        merchantId: 'merchant-1',
        editingRule,
        onSubmit,
      })
    );

    await waitFor(() => {
      expect(result.current.searching).toBe(false);
    });
    expect(result.current.options).toEqual([]);
    expect(result.current.selectedLabel).toBe('Accessories');

    await act(async () => {
      await result.current.handleSave();
    });
    expect(onSubmit).toHaveBeenCalledWith({
      ruleId: 'rule-9',
      expectedRowVersion: 4,
      targetType: 'category',
      targetId: 'cat-1',
      effect: 'deny',
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
      active: false,
    });
  });
});
