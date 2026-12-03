// @vitest-environment jsdom
import type {
  PayOnDeliveryRule,
  PayOnDeliverySelectorItem,
} from '@baci/shared/contracts';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchPodTargets } from './pod-api';
import { usePodRuleEditorState } from './use-rule-editor-state';

vi.mock('./pod-api', () => ({
  searchPodTargets: vi.fn(),
}));

const RULE: PayOnDeliveryRule = {
  id: 'rule-1',
  targetType: 'brand',
  targetId: 'brand-1',
  targetLabel: 'Tecno',
  isTargetValid: true,
  effect: 'allow',
  minimumProductSubtotal: '15000.00',
  maximumProductSubtotal: '500000.00',
  active: true,
  rowVersion: 2,
  updatedAt: '2026-12-02T00:00:00Z',
};

describe('usePodRuleEditorState', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('synchronizes fields when editingRule changes and cancels stale async target searches', async () => {
    let resolveFirst!: (items: PayOnDeliverySelectorItem[]) => void;
    vi.mocked(searchPodTargets)
      .mockImplementationOnce(
        () =>
          new Promise<PayOnDeliverySelectorItem[]>((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockResolvedValueOnce([
        { id: 'brand-2', label: 'Samsung', subtitle: null, isActive: true },
      ]);

    const { result, rerender } = renderHook(
      ({ editingRule }: { editingRule: PayOnDeliveryRule | null }) =>
        usePodRuleEditorState({
          open: true,
          merchantId: 'merchant-1',
          editingRule,
          onSubmit: vi.fn(async () => undefined),
        }),
      { initialProps: { editingRule: RULE as PayOnDeliveryRule | null } }
    );

    expect(result.current.targetId).toBe('brand-1');
    expect(result.current.selectedLabel).toBe('Tecno');
    expect(result.current.minSubtotal).toBe('15000.00');

    await waitFor(() => {
      expect(searchPodTargets).toHaveBeenCalledTimes(1);
    });

    // Update searchQuery before first request settles so first response must be ignored
    act(() => {
      result.current.setSearchQuery('Sam');
    });

    await waitFor(() => {
      expect(result.current.options).toEqual([
        { id: 'brand-2', label: 'Samsung', subtitle: null, isActive: true },
      ]);
    });

    // Resolving the stale earlier search must NOT overwrite the newer results
    await act(async () => {
      resolveFirst([
        { id: 'stale-brand', label: 'Stale', subtitle: null, isActive: true },
      ]);
      await Promise.resolve();
    });
    expect(result.current.options[0]?.label).toBe('Samsung');

    // Syncing to a refreshed rowVersion updates editor state cleanly
    rerender({
      editingRule: {
        ...RULE,
        rowVersion: 3,
        maximumProductSubtotal: '750000.00',
      },
    });
    expect(result.current.maxSubtotal).toBe('750000.00');
  });

  it('validates missing target and invalid bounds before submitting', async () => {
    vi.mocked(searchPodTargets).mockResolvedValue([]);
    const onSubmit = vi.fn(async () => undefined);

    const { result } = renderHook(() =>
      usePodRuleEditorState({
        open: true,
        merchantId: 'merchant-1',
        editingRule: null,
        onSubmit,
      })
    );

    await act(async () => {
      await result.current.submitForm();
    });
    expect(result.current.formError).toMatch(/select a brand/i);
    expect(onSubmit).not.toHaveBeenCalled();

    act(() => {
      result.current.selectTargetType('all');
      result.current.setMinSubtotal('500');
      result.current.setMaxSubtotal('100');
    });
    await act(async () => {
      await result.current.submitForm();
    });
    expect(result.current.formError).toMatch(/greater than or equal/i);
    expect(onSubmit).not.toHaveBeenCalled();

    act(() => {
      result.current.setMaxSubtotal('1000');
    });
    await act(async () => {
      await result.current.submitForm();
    });
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        ruleId: null,
        expectedRowVersion: 0,
        targetType: 'all',
        targetId: null,
        minimumProductSubtotal: '500.00',
        maximumProductSubtotal: '1000.00',
        active: true,
      })
    );
  });
});
