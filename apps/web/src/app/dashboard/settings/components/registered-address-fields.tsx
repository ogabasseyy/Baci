import type { UseFormReturn } from 'react-hook-form';
import type { z } from 'zod';
import { Input } from '@/components/ui/input';
import type { SettingsFormValues, settingsSchema } from './settings-utils';

type SettingsFormInput = z.input<typeof settingsSchema>;

interface RegisteredAddressFieldsProps {
  form: UseFormReturn<SettingsFormInput, unknown, SettingsFormValues>;
}

export function RegisteredAddressFields({
  form,
}: RegisteredAddressFieldsProps) {
  const addressErrors = form.formState.errors.registered_address;

  return (
    <fieldset className="grid gap-3 rounded-lg border border-border/60 p-4">
      <legend className="px-1 font-medium text-sm">Registered address</legend>
      <p className="text-muted-foreground text-sm">
        Published as structured Store address metadata for local search and
        customer trust.
      </p>
      <label className="grid gap-1.5" htmlFor="registered_address_street">
        <span className="font-medium text-sm">Street address</span>
        <Input
          id="registered_address_street"
          maxLength={255}
          placeholder="e.g. 2 Olaide Tomori St, Ikeja"
          aria-invalid={Boolean(addressErrors?.street)}
          {...form.register('registered_address.street')}
        />
      </label>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="grid gap-1.5" htmlFor="registered_address_city">
          <span className="font-medium text-sm">City</span>
          <Input
            id="registered_address_city"
            maxLength={255}
            placeholder="e.g. Lagos"
            aria-invalid={Boolean(addressErrors?.city)}
            {...form.register('registered_address.city')}
          />
        </label>
        <label className="grid gap-1.5" htmlFor="registered_address_state">
          <span className="font-medium text-sm">State / Region</span>
          <Input
            id="registered_address_state"
            maxLength={255}
            placeholder="e.g. Lagos State"
            aria-invalid={Boolean(addressErrors?.state)}
            {...form.register('registered_address.state')}
          />
        </label>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <label
          className="grid gap-1.5"
          htmlFor="registered_address_postal_code"
        >
          <span className="font-medium text-sm">Postal code</span>
          <Input
            id="registered_address_postal_code"
            maxLength={32}
            placeholder="e.g. 100271"
            aria-invalid={Boolean(addressErrors?.postal_code)}
            {...form.register('registered_address.postal_code')}
          />
        </label>
        <label className="grid gap-1.5" htmlFor="registered_address_country">
          <span className="font-medium text-sm">Address country</span>
          <Input
            id="registered_address_country"
            maxLength={100}
            placeholder="e.g. Nigeria"
            aria-invalid={Boolean(addressErrors?.country)}
            {...form.register('registered_address.country')}
          />
        </label>
      </div>
    </fieldset>
  );
}
