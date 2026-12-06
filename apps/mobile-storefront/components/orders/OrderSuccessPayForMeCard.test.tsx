import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { Share } from 'react-native';
import Colors from '@/constants/Colors';
import { OrderSuccessPayForMeCard } from './OrderSuccessPayForMeCard';

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn().mockResolvedValue(true),
}));

describe('OrderSuccessPayForMeCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders nothing for missing or invalid tokens', () => {
    const { toJSON } = render(
      <OrderSuccessPayForMeCard
        colors={Colors.light}
        isDark={false}
        payForMeToken="not-valid"
      />
    );
    expect(toJSON()).toBeNull();
  });

  it('renders shareable Pay for Me link and triggers Share + Clipboard', async () => {
    const shareSpy = jest.spyOn(Share, 'share').mockResolvedValue({
      action: Share.sharedAction,
      activityType: undefined,
    });

    render(
      <OrderSuccessPayForMeCard
        colors={Colors.light}
        isDark={false}
        orderNumber="ORD-9001"
        payForMeToken="pfm_0123456789abcdef0123456789abcdef"
      />
    );

    expect(screen.getByText('Share Pay for Me Link')).toBeTruthy();
    expect(
      screen.getByText(/\/pay-for-me\/pfm_0123456789abcdef0123456789abcdef/)
    ).toBeTruthy();

    fireEvent.press(screen.getByTestId('pay-for-me-copy-button'));
    await waitFor(() => {
      expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
        expect.stringContaining(
          '/pay-for-me/pfm_0123456789abcdef0123456789abcdef'
        )
      );
    });

    fireEvent.press(screen.getByTestId('pay-for-me-share-button'));
    await waitFor(() => {
      expect(shareSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          url: expect.stringContaining(
            '/pay-for-me/pfm_0123456789abcdef0123456789abcdef'
          ),
        })
      );
    });
    shareSpy.mockRestore();
  });
});
