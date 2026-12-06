import type { PayOnDeliveryManagementState } from '@baci/shared/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PodSettingsForm } from './settings-form';

const BASE_STATE: PayOnDeliveryManagementState = {
  settings: {
    masterEnabled: false,
    currency: 'NGN',
    locationMode: 'all',
    minimumProductSubtotal: '15000.00',
    maximumProductSubtotal: '500000.00',
    settingsVersion: 3,
    activeAllowRuleCount: 1,
  },
  locations: [],
  shippingZones: [],
  merchantCountryCode: 'NG',
  rules: [],
};

describe('PodSettingsForm', () => {
  it('saves master switch immediately on toggle and saves normalized subtotal limits', async () => {
    const onToggleMaster = vi.fn(async () => undefined);
    const onSaveLimits = vi.fn(async () => undefined);
    render(
      <PodSettingsForm
        state={BASE_STATE}
        saving={false}
        onToggleMaster={onToggleMaster}
        onSaveLimits={onSaveLimits}
      />
    );

    const toggle = screen.getByRole('switch', {
      name: /enable pay on delivery/i,
    });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText('Off')).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(onToggleMaster).toHaveBeenCalledWith(true);

    fireEvent.change(screen.getByLabelText(/minimum product subtotal/i), {
      target: { value: '20000' },
    });
    fireEvent.change(screen.getByLabelText(/maximum product subtotal/i), {
      target: { value: '750000.5' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save limits/i }));

    await waitFor(() => {
      expect(onSaveLimits).toHaveBeenCalledWith({
        minimumProductSubtotal: '20000.00',
        maximumProductSubtotal: '750000.50',
      });
    });
  });

  it('rejects negative bounds and minimum greater than maximum without calling onSaveLimits', () => {
    const onSaveLimits = vi.fn(async () => undefined);
    render(
      <PodSettingsForm
        state={BASE_STATE}
        saving={false}
        onToggleMaster={vi.fn(async () => undefined)}
        onSaveLimits={onSaveLimits}
      />
    );

    fireEvent.change(screen.getByLabelText(/minimum product subtotal/i), {
      target: { value: '-5' },
    });
    const form = screen
      .getByRole('button', { name: /save limits/i })
      .closest('form');
    expect(form).not.toBeNull();
    if (form) fireEvent.submit(form);
    expect(screen.getByRole('alert')).toHaveTextContent(/non-negative amount/i);
    expect(onSaveLimits).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/minimum product subtotal/i), {
      target: { value: '600000' },
    });
    fireEvent.change(screen.getByLabelText(/maximum product subtotal/i), {
      target: { value: '100000' },
    });
    if (form) fireEvent.submit(form);
    expect(screen.getByRole('alert')).toHaveTextContent(
      /greater than or equal to minimum/i
    );
    expect(onSaveLimits).not.toHaveBeenCalled();
  });

  it('collapses order limits by default when none are configured and disables controls while saving', () => {
    const emptyLimitsState: PayOnDeliveryManagementState = {
      ...BASE_STATE,
      settings: {
        ...BASE_STATE.settings,
        masterEnabled: true,
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
      },
    };
    const { rerender } = render(
      <PodSettingsForm
        state={emptyLimitsState}
        saving={true}
        onToggleMaster={vi.fn(async () => undefined)}
        onSaveLimits={vi.fn(async () => undefined)}
      />
    );

    expect(
      screen.getByRole('switch', { name: /enable pay on delivery/i })
    ).toBeDisabled();
    expect(screen.getByText('On')).toBeInTheDocument();
    expect(
      screen.queryByLabelText(/minimum product subtotal/i)
    ).not.toBeInTheDocument();

    rerender(
      <PodSettingsForm
        state={{
          ...BASE_STATE,
          settings: {
            ...BASE_STATE.settings,
            masterEnabled: true,
            minimumProductSubtotal: null,
            maximumProductSubtotal: '250000.00',
            settingsVersion: 4,
          },
        }}
        saving={false}
        onToggleMaster={vi.fn(async () => undefined)}
        onSaveLimits={vi.fn(async () => undefined)}
      />
    );

    expect(screen.getByLabelText(/maximum product subtotal/i)).toHaveValue(
      250000
    );
  });
});
