import { fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { PayForMeFields } from './PayForMeFields';

describe('PayForMeFields', () => {
  it('renders optional payer inputs and forwards text edits', () => {
    const onChange = jest.fn();
    render(
      <PayForMeFields
        colors={Colors.light}
        details={{ name: '', email: '', note: '' }}
        onChange={onChange}
      />
    );

    expect(
      screen.getByText(/Pay in Full or Pay in Installments/i)
    ).toBeTruthy();

    fireEvent.changeText(screen.getByTestId('pay-for-me-name-input'), 'Tunde');
    expect(onChange).toHaveBeenCalledWith({
      name: 'Tunde',
      email: '',
      note: '',
    });

    fireEvent.changeText(
      screen.getByTestId('pay-for-me-email-input'),
      'tunde@example.com'
    );
    expect(onChange).toHaveBeenCalledWith({
      name: '',
      email: 'tunde@example.com',
      note: '',
    });

    fireEvent.changeText(
      screen.getByTestId('pay-for-me-note-input'),
      'Birthday gift!'
    );
    expect(onChange).toHaveBeenCalledWith({
      name: '',
      email: '',
      note: 'Birthday gift!',
    });
  });

  it('shows validation alert only when a non-empty email is invalid', () => {
    const { rerender } = render(
      <PayForMeFields
        colors={Colors.light}
        details={{ name: '', email: 'bad-email', note: '' }}
        onChange={jest.fn()}
      />
    );

    expect(screen.getByText(/Enter a valid email address/i)).toBeTruthy();

    rerender(
      <PayForMeFields
        colors={Colors.light}
        details={{ name: '', email: '', note: '' }}
        onChange={jest.fn()}
      />
    );
    expect(screen.queryByText(/Enter a valid email address/i)).toBeNull();
  });
});
