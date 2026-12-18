import { fireEvent, render, screen } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import type { SettingsFormValues, settingsSchema } from './settings-utils';
import { StorefrontProfileFields } from './storefront-profile-fields';

function StorefrontProfileFieldsHarness() {
  const form = useForm<
    z.input<typeof settingsSchema>,
    unknown,
    SettingsFormValues
  >({
    defaultValues: {
      business_name: 'Merchant A',
      country: 'NG',
      phone: '+2348031234567',
      registered_address: {
        street: '2 Olaide Tomori St',
        city: 'Ikeja',
        state: 'Lagos',
        postal_code: '100271',
        country: 'Nigeria',
      },
      site_description: 'Quality products for everyday life.',
      site_tagline: 'Quality devices and fast delivery',
      site_title: 'Merchant A — Phones & Laptops',
      social_media_twitter: '@merchanta',
      support_email: 'support@example.com',
      support_phone: '+2348000000000',
    },
  });

  return <StorefrontProfileFields form={form} />;
}

describe('StorefrontProfileFields', () => {
  it('renders the editable storefront profile at the readiness anchor', () => {
    render(<StorefrontProfileFieldsHarness />);

    expect(screen.getByText('Storefront profile')).toBeInTheDocument();
    expect(screen.getByTestId('storefront-profile')).toBeInTheDocument();
    expect(screen.getByLabelText('Storefront title (SEO)')).toHaveValue(
      'Merchant A — Phones & Laptops'
    );
    expect(screen.getByLabelText('Storefront title (SEO)')).toHaveAttribute(
      'maxlength',
      '60'
    );
    expect(screen.getByLabelText('Store tagline')).toHaveValue(
      'Quality devices and fast delivery'
    );
    expect(screen.getByLabelText('Store tagline')).toHaveAttribute(
      'maxlength',
      '90'
    );
    expect(screen.getByLabelText('Store description')).toHaveValue(
      'Quality products for everyday life.'
    );
    expect(screen.getByLabelText('X (Twitter) handle')).toHaveValue(
      '@merchanta'
    );
    expect(screen.getByLabelText('Public support email')).toHaveValue(
      'support@example.com'
    );
    expect(screen.getByLabelText('Public support phone')).toHaveValue(
      '+2348000000000'
    );
    expect(screen.getByLabelText('Street address')).toHaveValue(
      '2 Olaide Tomori St'
    );
    expect(screen.getByLabelText('City')).toHaveValue('Ikeja');
    expect(screen.getByLabelText('State / Region')).toHaveValue('Lagos');
    expect(screen.getByLabelText('Postal code')).toHaveValue('100271');
    expect(screen.getByLabelText('Address country')).toHaveValue('Nigeria');
  });

  it('shows the business phone couriers call as its own clearly labelled field', () => {
    render(<StorefrontProfileFieldsHarness />);

    const businessPhone = screen.getByRole('textbox', {
      name: 'Business phone (used for courier pickups)',
    });
    expect(businessPhone).toHaveValue('+2348031234567');
    expect(businessPhone).toHaveAccessibleDescription(
      'Couriers call this number to collect your orders. Enter the full number with its country code, for example +234 801 234 5678.'
    );
  });

  it('keeps merchant-entered profile changes in the shared settings form', () => {
    render(<StorefrontProfileFieldsHarness />);

    fireEvent.change(screen.getByLabelText('Storefront title (SEO)'), {
      target: { value: 'New SERP Title' },
    });
    fireEvent.change(screen.getByLabelText('Store description'), {
      target: { value: 'A new merchant description.' },
    });
    fireEvent.change(screen.getByLabelText('City'), {
      target: { value: 'Lekki' },
    });

    expect(screen.getByLabelText('Storefront title (SEO)')).toHaveValue(
      'New SERP Title'
    );
    expect(screen.getByText('14/60')).toBeInTheDocument();
    expect(screen.getByLabelText('Store description')).toHaveValue(
      'A new merchant description.'
    );
    expect(screen.getByLabelText('City')).toHaveValue('Lekki');
  });
});
