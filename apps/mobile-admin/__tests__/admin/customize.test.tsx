import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  alert: vi.fn(),
  back: vi.fn(),
  config: {
    root: { title: 'Store' },
    content: [{ type: 'Hero', props: { title: 'Old' } }],
  },
  edit: vi.fn(),
  api: vi.fn(),
  messages: [] as never[],
  publish: vi.fn(),
  saveDraft: vi.fn(),
}));

vi.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => ReactNode } }) => (
      <>{options?.headerRight?.()}</>
    ),
  },
  useRouter: () => ({
    back: mocks.back,
  }),
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      background: '#020617',
      card: '#111827',
      primary: '#3b82f6',
      text: '#f8fafc',
      textMuted: '#94a3b8',
      textSecondary: '#94a3b8',
    },
    shadows: {
      md: {},
    },
  }),
}));

vi.mock('@/hooks/useMerchant', () => ({
  useMerchant: () => ({
    merchant: { id: 'synthetic', user_id: 'owner' },
    storeUrl: 'store.usebaci.com',
  }),
}));

vi.mock('@/hooks/useBuilderConfig', () => ({
  useBuilderConfig: () => ({
    config: mocks.config,
    configData: { canEdit: true },
    editLocalDraft: mocks.edit,
    configError: null,
    hasUnsavedChanges: true,
    isLoadingConfig: false,
    isProcessingAI: false,
    isPublishing: false,
    isSavingDraft: false,
    messages: mocks.messages,
    publish: mocks.publish,
    saveDraft: mocks.saveDraft,
    sendMessage: vi.fn(),
  }),
}));

vi.mock('@/components/customize/CustomizeChatPanel', async () => {
  const { Text } = await import('react-native');
  return {
    CustomizeChatPanel: () => (
      <section aria-label="customize-chat-panel">
        <Text>Chat panel</Text>
      </section>
    ),
  };
});

vi.mock('@/components/customize/CustomizePreviewPane', () => ({
  CustomizePreviewPane: ({ previewUrl }: { previewUrl: string }) => (
    <section aria-label="customize-preview-pane">{previewUrl}</section>
  ),
}));

vi.mock('@/components/ui/ScreenSkeleton', async () => {
  const { Text } = await import('react-native');
  return {
    ScreenSkeleton: () => (
      <div>
        <Text>loading skeleton</Text>
      </div>
    ),
  };
});

vi.mock('@react-native-vector-icons/ionicons', () => ({
  Ionicons: () => null,

  default: () => null,
  __esModule: true,
}));

vi.mock('react-native', () => {
  const Text = ({ children }: { children?: ReactNode }) => (
    <span>{children}</span>
  );

  return {
    TextInput: ({
      value,
      onChangeText,
    }: {
      value: string;
      onChangeText: (s: string) => void;
    }) => (
      <input value={value} onChange={(e) => onChangeText(e.target.value)} />
    ),
    StatusBar: () => null,
    ActivityIndicator: () => <Text>loading</Text>,
    Alert: {
      alert: mocks.alert,
    },
    ScrollView: Text,
    FlatList: () => null,
    Pressable: ({
      children,
      disabled,
      onPress,
    }: {
      children?: ReactNode;
      disabled?: boolean;
      onPress?: () => void;
    }) => (
      <button disabled={disabled} onClick={() => onPress?.()} type="button">
        {children}
      </button>
    ),
    Text,
    StyleSheet: {
      absoluteFillObject: { position: 'absolute', inset: 0 },
      create: (styles: Record<string, unknown>) => styles,
    },
    View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  };
});

vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
}));

import CustomizeScreen from '@/app/(admin)/customize';

describe('CustomizeScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the chat view by default and forwards save actions', () => {
    render(<CustomizeScreen />);

    expect(
      screen.getByRole('region', { name: 'customize-chat-panel' })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText('Save'));

    expect(mocks.saveDraft).toHaveBeenCalledTimes(1);
    expect(mocks.saveDraft).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        onError: expect.any(Function),
        onSuccess: expect.any(Function),
      })
    );
  });

  it('surfaces save draft errors through the alert handler', () => {
    mocks.saveDraft.mockImplementationOnce(
      (_: unknown, callbacks?: unknown) => {
        if (
          callbacks &&
          typeof callbacks === 'object' &&
          'onError' in callbacks &&
          typeof callbacks.onError === 'function'
        ) {
          callbacks.onError(new Error('Save failed'));
        }
      }
    );

    render(<CustomizeScreen />);

    fireEvent.click(screen.getByText('Save'));

    expect(mocks.alert).toHaveBeenCalledWith('Error', 'Save failed');
  });

  it('switches to the preview pane', () => {
    render(<CustomizeScreen />);

    fireEvent.click(screen.getByText('Preview'));

    expect(
      screen.getByRole('region', { name: 'customize-preview-pane' })
    ).toHaveTextContent('https://store.usebaci.com/?preview=true&t=');
  });
});

vi.mock('expo-crypto', () => ({ randomUUID: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ apiClient: mocks.api }));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

it('keeps both drafts available and applies manual template edits without AI or publication', async () => {
  vi.stubEnv('EXPO_PUBLIC_MOBILE_DRAFT', 'true');
  const client = new QueryClient();
  try {
    mocks.api
      .mockResolvedValueOnce({ draft: { version: 9, title: 'Custom' } })
      .mockResolvedValueOnce({ isDefault: false, canEdit: true });
    render(
      <QueryClientProvider client={client}>
        <CustomizeScreen />
      </QueryClientProvider>
    );
    expect(await screen.findByText('Choose a design')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Edit saved template'));
    fireEvent.click(screen.getByText('Edit homepage headline'));
    fireEvent.change(screen.getAllByRole('textbox')[0], {
      target: { value: 'New' },
    });
    fireEvent.click(screen.getByText('Apply to draft'));
    expect(mocks.edit).toHaveBeenCalledWith({
      root: { title: 'Store' },
      content: [{ type: 'Hero', props: { title: 'New' } }],
    });
    expect(mocks.api).toHaveBeenCalledTimes(2);
    expect(mocks.publish).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    client.clear();
  }
});

it('offers a scoped rewrite for templates without changing the stored draft until applied', async () => {
  vi.stubEnv('EXPO_PUBLIC_MOBILE_DRAFT', 'true');
  const client = new QueryClient();
  vi.clearAllMocks();
  try {
    mocks.api.mockResolvedValueOnce({ draft: null }).mockResolvedValueOnce({
      config: {
        content: [{ type: 'Hero', props: { id: 'hero', title: 'New copy' } }],
      },
    });
    render(
      <QueryClientProvider client={client}>
        <CustomizeScreen />
      </QueryClientProvider>
    );
    fireEvent.click(await screen.findByText('Edit homepage headline'));
    fireEvent.change(screen.getAllByRole('textbox')[1], {
      target: { value: 'Shorten' },
    });
    fireEvent.click(screen.getByText('Rewrite headline'));
    expect(await screen.findByDisplayValue('New copy')).toBeInTheDocument();
    expect(mocks.edit).not.toHaveBeenCalled();
    expect(mocks.saveDraft).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(
      JSON.parse(mocks.api.mock.calls[1][1].body).currentConfig.content
    ).toEqual([{ type: 'Hero', props: { id: 'hero', title: 'Old' } }]);
  } finally {
    vi.unstubAllEnvs();
    client.clear();
  }
});

vi.mock('react-native-webview', () => ({ WebView: () => null }));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: vi.fn() }));

const auth = vi.hoisted(() => ({ user: { id: 'owner' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
it('keeps staff in the permission-checked template editor without owner inspection', async () => {
  vi.stubEnv('EXPO_PUBLIC_MOBILE_DRAFT', 'true');
  auth.user.id = 'staff';
  mocks.api.mockClear();
  const client = new QueryClient();
  try {
    render(
      <QueryClientProvider client={client}>
        <CustomizeScreen />
      </QueryClientProvider>
    );
    expect(screen.getByText('Design storefront')).toBeInTheDocument();
    expect(mocks.api).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('about'));
    act(() => {
      mocks.alert.mock.calls.at(-1)?.[2][1].onPress();
    });
    expect(screen.getByText('Draft only')).toBeInTheDocument();
    expect(screen.queryByText('Publish')).toBeNull();
  } finally {
    auth.user.id = 'owner';
    vi.unstubAllEnvs();
    client.clear();
  }
});
