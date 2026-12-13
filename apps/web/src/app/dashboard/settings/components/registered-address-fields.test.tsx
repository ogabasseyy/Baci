// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { RegisteredAddressFields } from './registered-address-fields';
import type { SettingsFormValues, settingsSchema } from './settings-utils';

function Harness({
  defaultValues,
}: {
  defaultValues?: Partial<z.input<typeof settingsSchema>>;
}) {
  const form = useForm<
    z.input<typeof settingsSchema>,
    unknown,
    SettingsFormValues
  >({
    defaultValues: {
      business_name: 'Ada Fashion',
      country: 'NG',
      registered_address: {
        street: '2 Olaide Tomori St',
        city: 'Ikeja',
        state: 'Lagos',
        postal_code: '100271',
        country: 'Nigeria',
      },
      ...defaultValues,
    },
  });

  return <RegisteredAddressFields form={form} />;
}

describe('RegisteredAddressFields', () => {
  it('renders all structured postal address inputs bound to react-hook-form', () => {
    render(<Harness />);

    expect(screen.getByLabelText('Street address')).toHaveValue(
      '2 Olaide Tomori St'
    );
    expect(screen.getByLabelText('City')).toHaveValue('Ikeja');
    expect(screen.getByLabelText('State / Region')).toHaveValue('Lagos');
    expect(screen.getByLabelText('Postal code')).toHaveValue('100271');
    expect(screen.getByLabelText('Address country')).toHaveValue('Nigeria');
  });
});
