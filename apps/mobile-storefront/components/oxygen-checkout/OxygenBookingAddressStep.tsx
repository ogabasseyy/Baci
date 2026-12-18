import {
  type OxygenBookingHomeAddress,
  oxygenBookingHomeAddressSchema,
} from '@baci/shared/oxygen';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { OxygenActionFooter } from './OxygenActionFooter';
import { OxygenButton, useOxygenColors } from './OxygenFormPrimitives';
import { OxygenHomeAddress } from './OxygenHomeAddress';
import type { OxygenFields } from './oxygen-form-utils';

export function OxygenBookingAddressStep({
  prefill,
  disabled,
  onConfirm,
  onBack,
}: {
  prefill?: OxygenFields;
  disabled: boolean;
  onConfirm: (address: OxygenBookingHomeAddress) => void;
  onBack: () => void;
}) {
  const colors = useOxygenColors();
  const [fields, setFields] = useState<OxygenFields>(prefill ?? {});
  const [searchPending, setSearchPending] = useState(false);
  const address = oxygenBookingHomeAddressSchema.safeParse({
    street: fields.home_street,
    house_number: fields.home_house_number,
    city: fields.home_city,
    lga: fields.home_lga,
    state: fields.home_state,
  });
  return (
    <View style={{ gap: 16 }}>
      <Text style={{ color: colors.textSecondary }}>
        Confirm your home address to continue with your Oxygen payment plan.
      </Text>
      <OxygenHomeAddress
        fields={fields}
        onChange={(patch) => setFields((current) => ({ ...current, ...patch }))}
        onSearchPendingChange={setSearchPending}
        busy={disabled}
      />
      <OxygenActionFooter>
        <OxygenButton
          title="Confirm home address"
          disabled={disabled || searchPending || !address.success}
          onPress={() => {
            if (address.success && !disabled && !searchPending)
              onConfirm(address.data);
          }}
        />
        <OxygenButton
          title="Back"
          secondary
          disabled={disabled}
          onPress={onBack}
        />
      </OxygenActionFooter>
    </View>
  );
}
