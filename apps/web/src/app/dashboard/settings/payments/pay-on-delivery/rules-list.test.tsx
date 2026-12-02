import type {
  PayOnDeliveryRule,
  PayOnDeliverySettings,
} from '@baci/shared/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PodRulesList } from './rules-list';

const SETTINGS: PayOnDeliverySettings = {
  merchantId: 'merchant-1',
  masterEnabled: true,
  currency: 'NGN',
  minimumProductSubtotal: null,
  maximumProductSubtotal: null,
  settingsVersion: 1,
  activeAllowRuleCount: 0,
};

const BRAND_RULE: PayOnDeliveryRule = {
  id: 'rule-1',
  merchantId: 'merchant-1',
  targetType: 'brand',
  productId: null,
  brandId: 'brand-1',
  categoryId: null,
  effect: 'allow',
  minimumProductSubtotal: '10000.00',
  maximumProductSubtotal: '500000.00',
  active: true,
  rowVersion: 1,
  targetLabel: 'Tecno',
  isTargetValid: true,
};

const INACTIVE_TARGET_RULE: PayOnDeliveryRule = {
  id: 'rule-2',
  merchantId: 'merchant-1',
  targetType: 'product',
  productId: 'prod-1',
  brandId: null,
  categoryId: null,
  effect: 'deny',
  minimumProductSubtotal: null,
  maximumProductSubtotal: null,
  active: false,
  rowVersion: 2,
  targetLabel: 'Archived Phone',
  isTargetValid: false,
};

describe('PodRulesList', () => {
  it('shows empty state and allow-all banner when enabled with zero active allow rules', () => {
    const onAddRule = vi.fn();
    const onAllowAllProducts = vi.fn();
    render(
      <PodRulesList
        settings={SETTINGS}
        rules={[]}
        busy={false}
        onAddRule={onAddRule}
        onAllowAllProducts={onAllowAllProducts}
        onEditRule={vi.fn()}
        onToggleRule={vi.fn()}
        onDeleteRule={vi.fn()}
      />
    );

    expect(
      screen.getByText(/no products are eligible yet/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/no eligibility rules yet/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /add rule/i }));
    fireEvent.click(
      screen.getByRole('button', { name: /allow all products/i })
    );
    expect(onAddRule).toHaveBeenCalledTimes(1);
    expect(onAllowAllProducts).toHaveBeenCalledTimes(1);
  });

  it('renders rule badges, disables re-enabling invalid targets, and invokes edit/toggle/delete callbacks', () => {
    const onEditRule = vi.fn();
    const onToggleRule = vi.fn();
    const onDeleteRule = vi.fn();

    render(
      <PodRulesList
        settings={{ ...SETTINGS, activeAllowRuleCount: 1 }}
        rules={[BRAND_RULE, INACTIVE_TARGET_RULE]}
        busy={false}
        onAddRule={vi.fn()}
        onAllowAllProducts={vi.fn()}
        onEditRule={onEditRule}
        onToggleRule={onToggleRule}
        onDeleteRule={onDeleteRule}
      />
    );

    expect(screen.getByText('Tecno')).toBeInTheDocument();
    expect(screen.getByText(/always denies pod/i)).toBeInTheDocument();
    expect(screen.getByText(/target inactive/i)).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: /toggle rule for archived phone/i })
    ).toBeDisabled();

    fireEvent.click(
      screen.getByRole('switch', { name: /toggle rule for tecno/i })
    );
    fireEvent.click(
      screen.getByRole('button', { name: /edit rule for tecno/i })
    );
    fireEvent.click(
      screen.getByRole('button', { name: /delete rule for tecno/i })
    );

    expect(onToggleRule).toHaveBeenCalledWith(BRAND_RULE, false);
    expect(onEditRule).toHaveBeenCalledWith(BRAND_RULE);
    expect(onDeleteRule).toHaveBeenCalledWith(BRAND_RULE);
  });
});
