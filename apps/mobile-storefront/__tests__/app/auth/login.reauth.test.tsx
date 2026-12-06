import { beforeAll, jest } from '@jest/globals';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Alert, BackHandler } from 'react-native';
import type { AuthLoginResumeState } from '@/components/auth/login-resume-state';
import type { AuthState } from '@/stores/auth-store.types';

const mockAlert = jest.fn();
const mockBack = jest.fn();
const mockCanDismiss = jest.fn();
const mockDismiss = jest.fn();
const mockReplace = jest.fn();
const mockSetParams = jest.fn();
const mockUseLocalSearchParams = jest.fn<() => { reauth?: string }>(() => ({}));
const mockClearAuthLoginResumeState = jest.fn<() => Promise<void>>();
const mockGetAuthLoginResumeState =
  jest.fn<(returnTo: string | null) => Promise<AuthLoginResumeState | null>>();
const mockSaveAuthLoginResumeState =
  jest.fn<(state: AuthLoginResumeState) => Promise<void>>();
const mockSignInWithApple = jest.fn<AuthState['signInWithApple']>();
const mockSignInWithGoogle = jest.fn<AuthState['signInWithGoogle']>();
const mockSignInWithOtp = jest.fn<AuthState['signInWithOtp']>();
const mockSignInWithPassword = jest.fn<AuthState['signInWithPassword']>();
const mockVerifyOtp = jest.fn<AuthState['verifyOtp']>();
const mockBackHandlerRemove = jest.fn();
const mockDismissKeyboard = jest.fn();
const mockWithKeyboardDismiss = jest.fn(
  <T extends (...args: never[]) => unknown>(handler: T) => handler
);

const mockAuthState = {
  isInitialized: true,
  isLoading: false,
  signInWithApple: mockSignInWithApple,
  signInWithGoogle: mockSignInWithGoogle,
  signInWithOtp: mockSignInWithOtp,
  signInWithPassword: mockSignInWithPassword,
  user: null as { id: string; email: string } | null,
  verifyOtp: mockVerifyOtp,
};

jest.mock('expo-router', () => ({
  router: {
    back: mockBack,
    canDismiss: mockCanDismiss,
    dismiss: mockDismiss,
    replace: mockReplace,
    setParams: mockSetParams,
  },
  Stack: {
    Screen: () => null,
  },
  useLocalSearchParams: () => mockUseLocalSearchParams(),
}));

jest.mock('expo-apple-authentication', () => ({
  isAvailableAsync: jest.fn(() => Promise.resolve(false)),
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({
    children,
    ...props
  }: {
    children?: ReactNode;
    [key: string]: unknown;
  }) => {
    const { View: MockView } =
      jest.requireActual<typeof import('react-native')>('react-native');

    return (
      <MockView testID="login-safe-area" {...props}>
        {children}
      </MockView>
    );
  },
}));

jest.mock('@/components/icons/GoogleLogo', () => ({
  GoogleLogo: () => null,
}));

jest.mock('@/components/ui/Logo', () => ({
  Logo: () => null,
}));

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'light',
}));

jest.mock('@/hooks/use-keyboard', () => ({
  TextContentTypes: {
    emailAddress: 'emailAddress',
    oneTimeCode: 'oneTimeCode',
    password: 'password',
  },
  useKeyboard: () => ({
    dismissKeyboard: mockDismissKeyboard,
    withKeyboardDismiss: mockWithKeyboardDismiss,
  }),
}));

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  }),
}));

jest.mock('@/components/auth/login-resume-state', () => ({
  clearAuthLoginResumeState: () => mockClearAuthLoginResumeState(),
  getAuthLoginResumeState: (returnTo: string | null) =>
    mockGetAuthLoginResumeState(returnTo),
  saveAuthLoginResumeState: (state: AuthLoginResumeState) =>
    mockSaveAuthLoginResumeState(state),
}));

jest.mock('@/stores/auth-store', () => ({
  useAuthStore: (selector: (state: typeof mockAuthState) => unknown) =>
    selector(mockAuthState),
}));

let LoginScreen: typeof import('@/app/auth/login').default;

beforeAll(async () => {
  LoginScreen = (await import('@/app/auth/login')).default;
});

describe('LoginScreen reauth flow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(mockAlert);
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation(
      () =>
        ({
          remove: mockBackHandlerRemove,
        }) as unknown as ReturnType<typeof BackHandler.addEventListener>
    );
    mockAuthState.isInitialized = true;
    mockAuthState.isLoading = false;
    mockAuthState.user = null;
    mockCanDismiss.mockReturnValue(false);
    mockSignInWithGoogle.mockResolvedValue({ success: true });
    mockClearAuthLoginResumeState.mockResolvedValue(undefined);
    mockGetAuthLoginResumeState.mockResolvedValue(null);
    mockSaveAuthLoginResumeState.mockResolvedValue(undefined);
    mockUseLocalSearchParams.mockReturnValue({});
  });

  it('stays open for re-authentication when reauth=1 is passed even if a stale user exists', async () => {
    mockAuthState.user = {
      id: 'user-1',
      email: 'shopper@example.com',
    };
    mockUseLocalSearchParams.mockReturnValue({ reauth: '1' });

    render(<LoginScreen />);

    expect(mockDismiss).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(screen.getByText('Continue with Code')).toBeOnTheScreen();

    fireEvent.press(screen.getByText('Google'));
    await waitFor(() => {
      expect(mockSignInWithGoogle).toHaveBeenCalledTimes(1);
    });
    expect(mockReplace).toHaveBeenCalledWith('/');
  });
});
