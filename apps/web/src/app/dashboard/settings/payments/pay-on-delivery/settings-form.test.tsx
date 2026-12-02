import type { PayOnDeliverySettings } from '@baci/shared/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PodSettingsForm } from './settings-form';

const BASE_SETTINGS: PayOnDeliverySettings = {
  merchantId: 'merchant-1',
  masterEnabled: false,
  currency: 'NGN',
  minimumProductSubtotal: '15000.00',
  maximumProductSubtotal: '500000.00',
  settingsVersion: 3,
  activeAllowRuleCount: 1,
};

describe('PodSettingsForm', () => {
  it('submits updated master switch and normalized decimal bounds', async () => {
    const onSave = vi.fn(async () => undefined);
    render(
      <PodSettingsForm
        settings={BASE_SETTINGS}
        saving={false}
        onSave={onSave}
      />
    );

    const toggle = screen.getByRole('switch', {
      name: /enable pay on delivery/i,
    });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();

    fireEvent.change(screen.getByLabelText(/minimum product subtotal/i), {
      target: { value: '20000' },
    });
    fireEvent.change(screen.getByLabelText(/maximum product subtotal/i), {
      target: { value: '750000.5' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        enabled: true,
        minimumProductSubtotal: '20000.00',
        maximumProductSubtotal: '750000.50',
      });
    });
  });

  it('rejects negative bounds and minimum greater than maximum without calling onSave', async () => {
    const onSave = vi.fn(async () => undefined);
    render(
      <PodSettingsForm
        settings={BASE_SETTINGS}
        saving={false}
        onSave={onSave}
      />
    );

    fireEvent.change(screen.getByLabelText(/minimum product subtotal/i), {
      target: { value: '-5' },
    });
    const form = screen
      .getByRole('button', { name: /save settings/i })
      .closest('form');
    expect(form).not.toBeNull();
    if (form) fireEvent.submit(form);
    expect(screen.getByRole('alert')).toHaveTextContent(/non-negative amount/i);
    expect(onSave).not.toHaveBeenCalled();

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
    expect(onSave).not.toHaveBeenCalled();
  });

  it('disables controls while saving and synchronizes local state when refreshed settings arrive', () => {
    const onSave = vi.fn(async () => undefined);
    const { rerender } = render(
      <PodSettingsForm settings={BASE_SETTINGS} saving={true} onSave={onSave} />
    );

    expect(
      screen.getByRole('switch', { name: /enable pay on delivery/i })
    ).toBeDisabled();
    expect(screen.getByLabelText(/minimum product subtotal/i)).toBeDisabled();
    expect(screen.getByLabelText(/maximum product subtotal/i)).toBeDisabled();
    expect(
      screen.getByRole('button', { name: /save settings/i })
    ).toBeDisabled();
    expect(screen.getByText('Version 3')).toBeInTheDocument();

    rerender(
      <PodSettingsForm
        settings={{
          ...BASE_SETTINGS,
          masterEnabled: true,
          minimumProductSubtotal: null,
          maximumProductSubtotal: '250000.00',
          settingsVersion: 4,
        }}
        saving={false}
        onSave={onSave}
      />
    );

    expect(
      screen.getByRole('switch', { name: /enable pay on delivery/i })
    ).toBeChecked();
    expect(screen.getByLabelText(/minimum product subtotal/i)).toHaveValue(
      null
    );
    expect(screen.getByLabelText(/maximum product subtotal/i)).toHaveValue(
      250000
    );
    expect(screen.getByText('Version 4')).toBeInTheDocument();
  });
});
