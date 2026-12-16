import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { WebBrowserResultType } from 'expo-web-browser';
import { Alert } from 'react-native';
import { LoginEmailStep } from '@/components/auth/LoginEmailStep';
import {
  PRIVACY_POLICY_URL,
  TERMS_OF_SERVICE_URL,
} from '@/components/settings/constants';
import Colors from '@/constants/Colors';
import { openInAppBrowser } from '@/lib/open-in-app-browser';

jest.mock('@/components/icons/GoogleLogo', () => ({
  GoogleLogo: () => null,
}));

jest.mock('@/lib/open-in-app-browser', () => ({
  openInAppBrowser: jest.fn(),
}));

const mockOpenInAppBrowser = jest.mocked(openInAppBrowser);

describe('LoginEmailStep legal links', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOpenInAppBrowser.mockResolvedValue({
      type: 'opened' as WebBrowserResultType,
    });
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  it('opens Terms of Service and Privacy Policy in the in-app browser', () => {
    render(
      <LoginEmailStep
        authMethod="otp"
        colors={Colors.light}
        email=""
        emailError={null}
        isAppleLoading={false}
        isGoogleLoading={false}
        isLoading={false}
        onAppleSignIn={jest.fn()}
        onContinue={jest.fn()}
        onEmailChange={jest.fn()}
        onGoogleSignIn={jest.fn()}
        onToggleAuthMethod={jest.fn()}
      />
    );

    fireEvent.press(
      screen.getByRole('link', { name: 'Open terms of service' })
    );
    fireEvent.press(screen.getByRole('link', { name: 'Open privacy policy' }));

    expect(mockOpenInAppBrowser).toHaveBeenCalledWith(TERMS_OF_SERVICE_URL);
    expect(mockOpenInAppBrowser).toHaveBeenCalledWith(PRIVACY_POLICY_URL);
  });

  it('shows a graceful alert instead of rejecting when legal links fail to open', async () => {
    mockOpenInAppBrowser
      .mockRejectedValueOnce(new Error('Unable to open URL'))
      .mockRejectedValueOnce(new Error('No Android Custom Tabs browser found'));

    render(
      <LoginEmailStep
        authMethod="otp"
        colors={Colors.light}
        email=""
        emailError={null}
        isAppleLoading={false}
        isGoogleLoading={false}
        isLoading={false}
        onAppleSignIn={jest.fn()}
        onContinue={jest.fn()}
        onEmailChange={jest.fn()}
        onGoogleSignIn={jest.fn()}
        onToggleAuthMethod={jest.fn()}
      />
    );

    fireEvent.press(
      screen.getByRole('link', { name: 'Open terms of service' })
    );
    fireEvent.press(screen.getByRole('link', { name: 'Open privacy policy' }));

    await waitFor(() => {
      expect(Alert.alert).toHaveBeenCalledTimes(2);
    });
    expect(Alert.alert).toHaveBeenNthCalledWith(
      1,
      'Unable to open link',
      'Unable to open link on this device.'
    );
    expect(Alert.alert).toHaveBeenNthCalledWith(
      2,
      'Unable to open link',
      'Unable to open link on this device.'
    );
  });
});
