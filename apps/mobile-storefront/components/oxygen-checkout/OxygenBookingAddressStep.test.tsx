import { fireEvent, render, screen } from '@testing-library/react-native';
import { OxygenBookingAddressStep } from './OxygenBookingAddressStep';

jest.mock('@/components/ui/AddressAutocomplete', () => ({
  AddressAutocomplete: ({
    onChangeText,
    onSelect,
  }: {
    onChangeText: (value: string) => void;
    onSelect: (place: object) => void;
  }) => {
    const { Text, TextInput } = require('react-native');
    return (
      <>
        <TextInput accessibilityLabel="Search" onChangeText={onChangeText} />
        <Text
          onPress={() =>
            onSelect({
              route: 'Replacement Road',
              streetNumber: '4',
              city: 'Ikeja',
              lga: 'Ikeja',
              state: 'Lagos',
              formattedAddress: '4 Replacement Road',
            })
          }
        >
          Use search result
        </Text>
      </>
    );
  },
}));

const prefill = {
  home_street: 'Delivery Road',
  home_house_number: '12',
  home_city: 'Ikeja',
  home_lga: 'Ikeja',
  home_state: 'Lagos',
};

it('blocks confirmation during replacement search and sends the selected address', () => {
  const onConfirm = jest.fn();
  render(
    <OxygenBookingAddressStep
      prefill={prefill}
      disabled={false}
      onConfirm={onConfirm}
      onBack={jest.fn()}
    />
  );
  fireEvent.press(screen.getByRole('button', { name: 'Change address' }));
  fireEvent.changeText(screen.getByLabelText('Search'), 'Replacement');
  expect(
    screen.getByRole('button', { name: 'Confirm home address' })
  ).toBeDisabled();
  expect(onConfirm).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('Use search result'));
  fireEvent.press(screen.getByRole('button', { name: 'Confirm home address' }));
  expect(onConfirm).toHaveBeenCalledWith({
    street: 'Replacement Road',
    house_number: '4',
    city: 'Ikeja',
    lga: 'Ikeja',
    state: 'Lagos',
  });
});

it('can return to the payment plan without submitting the suggested address', () => {
  const onConfirm = jest.fn();
  const onBack = jest.fn();
  render(
    <OxygenBookingAddressStep
      prefill={prefill}
      disabled={false}
      onConfirm={onConfirm}
      onBack={onBack}
    />
  );
  fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(onConfirm).not.toHaveBeenCalled();
});
