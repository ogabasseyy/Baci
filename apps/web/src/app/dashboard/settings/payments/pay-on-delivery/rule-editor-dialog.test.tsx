// @vitest-environment jsdom
import type { PayOnDeliveryRule } from '@baci/shared/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockSearchPodTargets = vi.fn();

vi.mock('./pod-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./pod-api')>();
  return {
    ...actual,
    searchPodTargets: (...args: unknown[]) => mockSearchPodTargets(...args),
  };
});

import { PodRuleEditorDialog } from './rule-editor-dialog';

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
const BRAND_ID = '00000000-0000-4000-8000-000000000010';

describe('PodRuleEditorDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchPodTargets.mockResolvedValue([
      { id: BRAND_ID, label: 'Tecno', subtitle: 'Brand', isActive: true },
    ]);
  });

  it('validates target selection and subtotal bounds, then submits a new rule', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <PodRuleEditorDialog
        open
        merchantId={MERCHANT_ID}
        currency="NGN"
        editingRule={null}
        saving={false}
        onClose={onClose}
        onSubmit={onSubmit}
      />
    );

    // Wait for debounced target search options to load
    const optionButton = await screen.findByRole('button', { name: /Tecno/i });
    expect(mockSearchPodTargets).toHaveBeenCalledWith({
      merchantId: MERCHANT_ID,
      targetType: 'brand',
      search: '',
    });

    // Submitting before selecting a target shows an error
    fireEvent.click(screen.getByRole('button', { name: /Create rule/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Select a brand before saving/i
    );
    expect(onSubmit).not.toHaveBeenCalled();

    // Select brand and enter invalid bounds (min > max)
    fireEvent.click(optionButton);
    fireEvent.change(screen.getByLabelText(/Min subtotal/i), {
      target: { value: '50000' },
    });
    fireEvent.change(screen.getByLabelText(/Max subtotal/i), {
      target: { value: '10000' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Create rule/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Maximum subtotal must be greater than or equal to minimum/i
    );
    expect(onSubmit).not.toHaveBeenCalled();

    // Enter valid bounds and submit
    fireEvent.change(screen.getByLabelText(/Min subtotal/i), {
      target: { value: '15000' },
    });
    fireEvent.change(screen.getByLabelText(/Max subtotal/i), {
      target: { value: '500000' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Create rule/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        ruleId: null,
        expectedRowVersion: 0,
        targetType: 'brand',
        targetId: BRAND_ID,
        effect: 'allow',
        minimumProductSubtotal: '15000.00',
        maximumProductSubtotal: '500000.00',
        active: true,
      });
    });
  });

  it('hydrates an existing rule for editing and handles selector search errors gracefully', async () => {
    mockSearchPodTargets.mockRejectedValueOnce(new Error('Selector failed'));
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const editingRule: PayOnDeliveryRule = {
      id: '00000000-0000-4000-8000-000000000055',
      targetType: 'brand',
      targetId: BRAND_ID,
      targetLabel: 'Tecno',
      isTargetValid: true,
      effect: 'allow',
      minimumProductSubtotal: '20000.00',
      maximumProductSubtotal: '400000.00',
      active: false,
      rowVersion: 5,
      updatedAt: '2026-12-02T00:00:00Z',
    };

    render(
      <PodRuleEditorDialog
        open
        merchantId={MERCHANT_ID}
        currency="NGN"
        editingRule={editingRule}
        saving={false}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />
    );

    expect(
      await screen.findByText(/No matching active brands found/i)
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Min subtotal/i)).toHaveValue(20000);
    expect(screen.getByLabelText(/Max subtotal/i)).toHaveValue(400000);

    fireEvent.click(screen.getByRole('button', { name: /Update rule/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        ruleId: editingRule.id,
        expectedRowVersion: 5,
        targetType: 'brand',
        targetId: BRAND_ID,
        effect: 'allow',
        minimumProductSubtotal: '20000.00',
        maximumProductSubtotal: '400000.00',
        active: false,
      });
    });
  });
});
