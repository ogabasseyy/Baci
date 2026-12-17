import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, Linking } from 'react-native';

const mockDeleteAccount = jest.fn();
const mockDismissTo = jest.fn();
const mockToastSuccess = jest.fn();
const mockToastError = jest.fn();
const mockStackScreen = jest.fn();

type AuthFixture =
  | { isLoading: false; redirectTo: '/auth/login'; user: null }
  | {
      isLoading: boolean;
      redirectTo: null;
      user: {
        app_metadata: { provider: string; providers: string[] };
        identities: { provider: string }[];
      };
    };

const mockUseRequireAuth = jest.fn(
  (): AuthFixture => ({
    isLoading: false,
    redirectTo: null,
    user: {
      app_metadata: { provider: 'email', providers: ['email'] },
      identities: [],
    },
  })
);

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: jest.fn(() => 'light'),
}));

jest.mock('@/stores/auth-store', () => ({
  useAuthStore: jest.fn(
    (
      selector: (state: { deleteAccount: typeof mockDeleteAccount }) => unknown
    ) => selector({ deleteAccount: mockDeleteAccount })
  ),
}));

jest.mock('@/hooks/use-auth-guard', () => ({
  useRequireAuth: () => mockUseRequireAuth(),
}));

jest.mock('@/components/ui/Toast', () => ({
  useToast: () => ({
    success: mockToastSuccess,
    error: mockToastError,
    Toast: () => null,
  }),
}));

jest.mock('expo-router', () => ({
  Redirect: ({ href }: { href: string }) => `Redirect:${href}`,
  Stack: {
    Screen: (props: { options: { title: string } }) => {
      mockStackScreen(props);
      return null;
    },
  },
  useRouter: () => ({
    dismissTo: mockDismissTo,
  }),
}));

import DeleteAccountScreen from '@/app/profile/delete-account';

const APPLE_REVOKE_URL = 'https://support.apple.com/en-us/102571';

describe('DeleteAccountScreen', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    mockUseRequireAuth.mockReturnValue({
      isLoading: false,
      redirectTo: null,
      user: {
        app_metadata: { provider: 'email', providers: ['email'] },
        identities: [],
      },
    });
  });

  it('renders deletion warnings and retention copy', () => {
    render(<DeleteAccountScreen />);

    expect(screen.getByText('Delete your account')).toBeOnTheScreen();
    expect(screen.getByText('What will be deleted now')).toBeOnTheScreen();
    expect(screen.getByText('What we retain for compliance')).toBeOnTheScreen();
  });

  it('keeps the delete-account title while authentication is loading', () => {
    mockUseRequireAuth.mockReturnValue({
      isLoading: true,
      redirectTo: null,
      user: {
        app_metadata: { provider: 'email', providers: ['email'] },
        identities: [],
      },
    });

    render(<DeleteAccountScreen />);

    expect(mockStackScreen).toHaveBeenCalledWith({
      options: { title: 'Delete Account' },
    });
    expect(screen.getByLabelText('Loading delete account')).toHaveProp(
      'accessibilityRole',
      'progressbar'
    );
  });

  it('requires confirmation before enabling delete button', () => {
    render(<DeleteAccountScreen />);

    const button = screen.getByRole('button', { name: 'Delete account' });
    expect(button).toBeDisabled();

    fireEvent.press(
      screen.getByRole('checkbox', {
        name: 'I understand this action is permanent',
      })
    );
    expect(button).not.toBeDisabled();
  });

  it('invokes account deletion after final confirmation', async () => {
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);

    mockDeleteAccount.mockResolvedValue({ success: true, usedApple: false });

    render(<DeleteAccountScreen />);
    fireEvent.press(
      screen.getByRole('checkbox', {
        name: 'I understand this action is permanent',
      })
    );
    fireEvent.press(screen.getByRole('button', { name: 'Delete account' }));

    // First alert: confirmation prompt
    const confirmButtons = alertSpy.mock.calls[0]?.[2] ?? [];
    const destructive = confirmButtons.find(
      (button) => button?.style === 'destructive'
    );

    await act(async () => {
      await destructive?.onPress?.();
    });

    expect(mockDeleteAccount).toHaveBeenCalledTimes(1);

    expect(mockDismissTo).toHaveBeenCalledWith('/');
    mockUseRequireAuth.mockReturnValue({
      isLoading: false,
      redirectTo: '/auth/login',
      user: null,
    });
    screen.rerender(<DeleteAccountScreen />);
    expect(screen.queryByText(/Redirect:/)).toBeNull();
    // Acknowledgement must not send another navigation action.
    const successButtons = alertSpy.mock.calls[1]?.[2] ?? [];
    const okButton = successButtons.find((button) => button?.text === 'OK');
    act(() => {
      okButton?.onPress?.();
    });

    expect(mockDismissTo).toHaveBeenCalledTimes(1);

    alertSpy.mockRestore();
  });

  it('shows error toast when deletion fails', async () => {
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);

    mockDeleteAccount.mockResolvedValue({
      success: false,
      error: 'Unable to delete your account right now.',
      usedApple: false,
    });

    render(<DeleteAccountScreen />);
    fireEvent.press(
      screen.getByRole('checkbox', {
        name: 'I understand this action is permanent',
      })
    );
    fireEvent.press(screen.getByRole('button', { name: 'Delete account' }));

    const confirmButtons = alertSpy.mock.calls[0]?.[2] ?? [];
    const destructive = confirmButtons.find(
      (button) => button?.style === 'destructive'
    );

    await act(async () => {
      await destructive?.onPress?.();
    });

    expect(mockDeleteAccount).toHaveBeenCalledTimes(1);
    expect(mockToastError).toHaveBeenCalledWith(
      'Unable to delete your account right now.'
    );
    expect(mockDismissTo).not.toHaveBeenCalled();

    alertSpy.mockRestore();
  });

  it('shows Apple revoke guidance when user has Apple provider', () => {
    mockUseRequireAuth.mockReturnValue({
      isLoading: false,
      redirectTo: null,
      user: {
        app_metadata: { provider: 'apple', providers: ['apple'] },
        identities: [],
      },
    });

    render(<DeleteAccountScreen />);

    expect(screen.getByText('Signed in with Apple?')).toBeOnTheScreen();
    expect(
      screen.getByRole('button', { name: 'Open Apple revoke guide' })
    ).toBeOnTheScreen();
  });

  it('shows an error toast if opening Apple revoke link fails', async () => {
    mockUseRequireAuth.mockReturnValue({
      isLoading: false,
      redirectTo: null,
      user: {
        app_metadata: { provider: 'apple', providers: ['apple'] },
        identities: [],
      },
    });

    const canOpenUrlSpy = jest
      .spyOn(Linking, 'canOpenURL')
      .mockResolvedValue(true);
    const openUrlSpy = jest
      .spyOn(Linking, 'openURL')
      .mockRejectedValue(new Error('open failed'));

    render(<DeleteAccountScreen />);
    fireEvent.press(
      screen.getByRole('button', { name: 'Open Apple revoke guide' })
    );

    await waitFor(() => {
      expect(canOpenUrlSpy).toHaveBeenCalledWith(APPLE_REVOKE_URL);
      expect(openUrlSpy).toHaveBeenCalledWith(APPLE_REVOKE_URL);
      expect(mockToastError).toHaveBeenCalledWith(
        'Unable to open Apple support link on this device.'
      );
    });
  });

  it('shows an error toast when Apple revoke URL cannot be opened on device', async () => {
    mockUseRequireAuth.mockReturnValue({
      isLoading: false,
      redirectTo: null,
      user: {
        app_metadata: { provider: 'apple', providers: ['apple'] },
        identities: [],
      },
    });

    const canOpenUrlSpy = jest
      .spyOn(Linking, 'canOpenURL')
      .mockResolvedValue(false);

    render(<DeleteAccountScreen />);
    fireEvent.press(
      screen.getByRole('button', { name: 'Open Apple revoke guide' })
    );

    await waitFor(() => {
      expect(canOpenUrlSpy).toHaveBeenCalledWith(APPLE_REVOKE_URL);
      expect(mockToastError).toHaveBeenCalledWith(
        'Unable to open Apple support link on this device.'
      );
    });
  });
});
