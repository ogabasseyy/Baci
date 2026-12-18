import { fireEvent, render } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { ProformaInvoiceFields } from './ProformaInvoiceFields';

describe('ProformaInvoiceFields', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-06T12:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('renders 1, 3, 7, and 14 day presets with 14 days selected by default', () => {
    const onInvoiceDueDaysChange = jest.fn();
    const { getByTestId, getByText } = render(
      <ProformaInvoiceFields
        colors={Colors.light}
        onInvoiceDueDaysChange={onInvoiceDueDaysChange}
      />
    );

    expect(getByTestId('invoice-due-days-14').props.accessibilityState).toEqual(
      { checked: true, selected: true }
    );
    expect(getByTestId('invoice-due-days-3').props.accessibilityState).toEqual({
      checked: false,
      selected: false,
    });
    expect(getByText('20 Dec 2026')).toBeTruthy();

    fireEvent.press(getByTestId('invoice-due-days-3'));
    expect(onInvoiceDueDaysChange).toHaveBeenCalledWith(3);
  });

  it('updates the due date preview for the selected due days preset', () => {
    const { getByTestId, getByText } = render(
      <ProformaInvoiceFields
        colors={Colors.light}
        invoiceDueDays={1}
        onInvoiceDueDaysChange={jest.fn()}
      />
    );

    expect(getByTestId('invoice-due-days-1').props.accessibilityState).toEqual({
      checked: true,
      selected: true,
    });
    expect(getByText('7 Dec 2026')).toBeTruthy();
  });
});
