import type { ReactNode } from 'react';
import { vi } from 'vitest';

const state = vi.hoisted(() => ({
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
    back: state.back,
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
    config: state.config,
    configData: { canEdit: true },
    editLocalDraft: state.edit,
    configError: null,
    hasUnsavedChanges: true,
    isLoadingConfig: false,
    isProcessingAI: false,
    isPublishing: false,
    isSavingDraft: false,
    messages: state.messages,
    publish: state.publish,
    saveDraft: state.saveDraft,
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
      alert: state.alert,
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

vi.mock('expo-crypto', () => ({ randomUUID: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ apiClient: state.api }));
vi.mock('react-native-webview', () => ({ WebView: () => null }));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: vi.fn() }));
export const mocks = state;
