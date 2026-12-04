import type {
  PayOnDeliveryRule,
  PayOnDeliverySettings,
} from '@baci/shared/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PodRulesList } from './rules-list';

const SETTINGS: PayOnDeliverySettings = {
  masterEnabled: true,
  currency: 'NGN',
  locationMode: 'all',
  minimumProductSubtotal: null,
  maximumProductSubtotal: null,
  settingsVersion: 1,
  activeAllowRuleCount: 0,
};

const SIMPLE_BRAND_RULE: PayOnDeliveryRule = {
  id: 'rule-simple',
  targetType: 'brand',
  targetId: 'brand-2',
  effect: 'allow',
  minimumProductSubtotal: null,
  maximumProductSubtotal: null,
  active: true,
  rowVersion: 1,
  targetLabel: 'Infinix',
  isTargetValid: true,
  updatedAt: '2026-12-02T00:00:00Z',
};

const CUSTOM_BRAND_RULE: PayOnDeliveryRule = {
  id: 'rule-1',
  targetType: 'brand',
  targetId: 'brand-1',
  effect: 'allow',
  minimumProductSubtotal: '10000.00',
  maximumProductSubtotal: '500000.00',
  active: true,
  rowVersion: 1,
  targetLabel: 'Tecno',
  isTargetValid: true,
  updatedAt: '2026-12-02T00:00:00Z',
};

const INACTIVE_TARGET_RULE: PayOnDeliveryRule = {
  id: 'rule-2',
  targetType: 'product',
  targetId: 'prod-1',
  effect: 'deny',
  minimumProductSubtotal: null,
  maximumProductSubtotal: null,
  active: false,
  rowVersion: 2,
  targetLabel: 'Archived Phone',
  isTargetValid: false,
  updatedAt: '2026-12-02T00:00:00Z',
};

describe('PodRulesList', () => {
  it('hides the card completely when only simple brand or allow-all rules exist', () => {
    const { container } = render(
      <PodRulesList
        settings={SETTINGS}
        rules={[SIMPLE_BRAND_RULE]}
        busy={false}
        onAddRule={vi.fn()}
        onEditRule={vi.fn()}
        onToggleRule={vi.fn()}
        onDeleteRule={vi.fn()}
      />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('renders exceptions and custom-limit rules directly and invokes edit/toggle/delete callbacks', () => {
    const onAddRule = vi.fn();
    const onEditRule = vi.fn();
    const onToggleRule = vi.fn();
    const onDeleteRule = vi.fn();

    render(
      <PodRulesList
        settings={{ ...SETTINGS, activeAllowRuleCount: 1 }}
        rules={[SIMPLE_BRAND_RULE, CUSTOM_BRAND_RULE, INACTIVE_TARGET_RULE]}
        busy={false}
        onAddRule={onAddRule}
        onEditRule={onEditRule}
        onToggleRule={onToggleRule}
        onDeleteRule={onDeleteRule}
      />
    );

    expect(
      screen.getByText(/exceptions & custom rules \(2\)/i)
    ).toBeInTheDocument();
    expect(screen.queryByText('Infinix')).not.toBeInTheDocument();
    expect(screen.getByText('Tecno')).toBeInTheDocument();
    expect(screen.getByText('Allow')).toBeInTheDocument();
    expect(screen.getByText('Exclude')).toBeInTheDocument();
    expect(
      screen.getByText(/excluded from pay on delivery/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/target inactive/i)).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: /toggle rule for archived phone/i })
    ).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /add exception/i }));
    fireEvent.click(
      screen.getByRole('switch', { name: /toggle rule for tecno/i })
    );
    fireEvent.click(
      screen.getByRole('button', { name: /edit rule for tecno/i })
    );
    fireEvent.click(
      screen.getByRole('button', { name: /delete rule for tecno/i })
    );

    expect(onAddRule).toHaveBeenCalledTimes(1);
    expect(onToggleRule).toHaveBeenCalledWith(CUSTOM_BRAND_RULE, false);
    expect(onEditRule).toHaveBeenCalledWith(CUSTOM_BRAND_RULE);
    expect(onDeleteRule).toHaveBeenCalledWith(CUSTOM_BRAND_RULE);
  });
});
