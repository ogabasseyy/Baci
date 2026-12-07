import { jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  InsuranceCardHeader,
  InsuranceValueRow,
  OptionBActivationCard,
} from './OrderDetailsInsuranceCard.primitives';

const colors = {
  card: '#ffffff',
  text: '#111827',
  textSecondary: '#6b7280',
} as const;

describe('OrderDetailsInsuranceCard primitives', () => {
  it('renders the shared insurance card header', () => {
    render(
      <InsuranceCardHeader
        colors={colors}
        iconColor={colors.textSecondary}
        iconName="shield-outline"
      />
    );

    expect(screen.getByText('Ogabassey Assurance')).toBeTruthy();
  });

  it('exposes the header title with a heading accessibility role', () => {
    render(
      <InsuranceCardHeader
        colors={colors}
        iconColor={colors.textSecondary}
        iconName="shield-outline"
      />
    );

    expect(
      screen.getByRole('header', { name: 'Ogabassey Assurance' })
    ).toBeTruthy();
  });

  it('renders an insurance label-value row', () => {
    render(
      <InsuranceValueRow colors={colors} label="Coverage" value="₦250,000" />
    );

    expect(screen.getByText('Coverage')).toBeTruthy();
    expect(screen.getByText('₦250,000')).toBeTruthy();
  });

  it('renders a row with an empty value without crashing', () => {
    render(<InsuranceValueRow colors={colors} label="Premium" value="" />);

    // Label still renders; the empty value is a benign minimal state.
    expect(screen.getByText('Premium')).toBeTruthy();
  });

  it('renders Option B activation CTA when delivered and handler is provided', () => {
    const onActivateProtection = jest.fn();
    render(
      <OptionBActivationCard
        colors={colors}
        isDelivered
        onActivateProtection={onActivateProtection}
      />
    );

    expect(screen.getByText('Ogabassey Assurance')).toBeTruthy();
    fireEvent.press(
      screen.getByRole('button', { name: 'Activate protection for this order' })
    );
    expect(onActivateProtection).toHaveBeenCalledTimes(1);
  });
});
