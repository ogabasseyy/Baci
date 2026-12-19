import { fireEvent, render, screen } from '@testing-library/react-native';
import { Keyboard } from 'react-native';
import Colors from '@/constants/Colors';
import { SavingsSheetContext } from './SavingsSheetContext';
import { SavingsSheetTextInput } from './SavingsSheetTextInput';
import { BvnField } from './setup/BvnField';
import { WalletFundPhonePrompt } from './WalletFundPhonePrompt';

jest.mock('@gorhom/bottom-sheet', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { TextInput: NativeTextInput } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    BottomSheetTextInput: (props: import('react-native').TextInputProps) =>
      React.createElement(NativeTextInput, {
        ...props,
        testID: 'gorhom-bottom-sheet-text-input',
      }),
  };
});

it('uses and forwards to the regular native input outside the savings sheet', () => {
  const onChangeText = jest.fn();
  render(
    <SavingsSheetTextInput
      accessibilityLabel="Contribution amount"
      onChangeText={onChangeText}
      placeholder="0.00"
      value="12"
    />
  );

  const input = screen.getByLabelText('Contribution amount');
  expect(input).toBeOnTheScreen();
  expect(input.props.testID).toBeUndefined();
  expect(input.props.placeholder).toBe('0.00');
  fireEvent.changeText(input, '34');
  expect(onChangeText).toHaveBeenCalledWith('34');
});

it('uses the distinct Gorhom input and forwards props inside the savings sheet', () => {
  const onChangeText = jest.fn();
  render(
    <SavingsSheetContext.Provider value>
      <SavingsSheetTextInput
        accessibilityLabel="Contribution amount"
        onChangeText={onChangeText}
        placeholder="0.00"
        value="12"
      />
    </SavingsSheetContext.Provider>
  );

  const sheetInput = screen.getByTestId('gorhom-bottom-sheet-text-input');
  expect(sheetInput).toBeOnTheScreen();
  expect(sheetInput.props.accessibilityLabel).toBe('Contribution amount');
  expect(sheetInput.props.placeholder).toBe('0.00');
  fireEvent.changeText(sheetInput, '56');
  expect(onChangeText).toHaveBeenCalledWith('56');
});

it('keeps both wallet setup inputs above the keyboard inside a plan', () => {
  render(
    <SavingsSheetContext.Provider value>
      <WalletFundPhonePrompt
        colors={Colors.light}
        onSubmit={async () => ({ success: true })}
      />
      <BvnField
        colors={Colors.light}
        value=""
        onChange={jest.fn()}
        editable
        error={null}
      />
    </SavingsSheetContext.Provider>
  );
  for (const label of ['Phone number', 'BVN'])
    expect(screen.getByLabelText(label).props.testID).toBe(
      'gorhom-bottom-sheet-text-input'
    );
  expect(screen.getByLabelText('BVN').props.secureTextEntry).toBe(true);
});

it('reveals the consent step after the last digit without submitting anything', () => {
  const keyboard = jest
    .spyOn(Keyboard, 'dismiss')
    .mockImplementation(() => undefined);
  try {
    const onChange = jest.fn();
    render(
      <SavingsSheetContext.Provider value>
        <BvnField
          colors={Colors.light}
          value=""
          onChange={onChange}
          editable
          error={null}
        />
      </SavingsSheetContext.Provider>
    );
    fireEvent.changeText(screen.getByLabelText('BVN'), '0000000000');
    expect(keyboard).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('BVN'), '00000000000');
    expect(keyboard).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('00000000000');
  } finally {
    keyboard.mockRestore();
  }
});
