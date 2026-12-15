import { afterEach, beforeAll, beforeEach, jest } from '@jest/globals';
import { renderHook } from '@testing-library/react-native';
import type { CartItem } from '@/stores/cart-store';
import type { useNegotiationModalController as UseNegotiationModalController } from './useNegotiationModalController';

type AuthUserResponse = {
  data: {
    user: { email?: string; id: string; phone?: string | null } | null;
  };
  error?: unknown | null;
};

type InsertResponse = {
  error: unknown | null;
};

const mockLogError = jest.fn<(message: string, error: unknown) => void>();
const mockGetUser = jest.fn<() => Promise<AuthUserResponse>>();
const mockInsert =
  jest.fn<(payload: Record<string, unknown>) => Promise<InsertResponse>>();
const mockFrom = jest.fn(() => ({ insert: mockInsert }));
const mockCreateNegotiationSessionId = jest.fn<() => string>(
  () => 'session-123'
);
const mockUploadNegotiationEvidence =
  jest.fn<(fileUri: string, merchantId: string | null) => Promise<string>>();
const mockEnsureNegotiationNativeModules = jest.fn<() => Promise<void>>();
const mockImpactAsync = jest.fn<(style: string) => Promise<void>>();
const mockLaunchImageLibraryAsync =
  jest.fn<
    (options: {
      mediaTypes: string[];
      quality: number;
    }) => Promise<{ canceled: boolean; assets: Array<{ uri: string }> }>
  >();

jest.mock('expo-crypto', () => ({
  randomUUID: () =>
    jest
      .requireActual<typeof import('node:crypto')>('node:crypto')
      .randomUUID(),
}));

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: mockLogError,
  }),
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getUser: mockGetUser,
    },
    from: mockFrom,
  },
}));

jest.mock('./negotiation-evidence', () => ({
  createNegotiationSessionId: mockCreateNegotiationSessionId,
  uploadNegotiationEvidence: mockUploadNegotiationEvidence,
}));

jest.mock('./negotiation-native-modules', () => ({
  ensureNegotiationNativeModules: mockEnsureNegotiationNativeModules,
  getNegotiationHapticsModule: () => ({
    ImpactFeedbackStyle: {
      Heavy: 'Heavy',
      Light: 'Light',
      Medium: 'Medium',
    },
    impactAsync: mockImpactAsync,
  }),
  getNegotiationImagePickerModule: () => ({
    launchImageLibraryAsync: mockLaunchImageLibraryAsync,
  }),
}));

let useNegotiationModalController: typeof UseNegotiationModalController;

beforeAll(async () => {
  ({ useNegotiationModalController } = await import(
    './useNegotiationModalController'
  ));
});

type ControllerParams = Parameters<typeof useNegotiationModalController>[0];

function renderController(overrides: Partial<ControllerParams> = {}) {
  return renderHook(
    (visible: boolean) =>
      useNegotiationModalController({
        currentPrice: 100000,
        itemInfo: {
          currentPrice: 100000,
          id: 'product-1',
          name: 'iPhone 13',
        },
        merchantId: 'merchant-1',
        successMessageFormatter: (price) => `Accepted at ${price}`,
        type: 'single',
        ...overrides,
        visible,
      }),
    { initialProps: overrides.visible ?? true }
  );
}

function createCartItem(overrides: Partial<CartItem> = {}): CartItem {
  return {
    id: 'line-1',
    name: 'iPhone 15 Pro',
    price: 1200000,
    product_id: 'product-1',
    quantity: 1,
    slug: 'iphone-15-pro',
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: null } });
  mockInsert.mockResolvedValue({ error: null });
  mockEnsureNegotiationNativeModules.mockResolvedValue(undefined);
  mockImpactAsync.mockResolvedValue(undefined);
  mockLaunchImageLibraryAsync.mockResolvedValue({
    assets: [],
    canceled: true,
  });
  mockUploadNegotiationEvidence.mockResolvedValue(
    'https://proof.example/upload.png'
  );
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

export {
  createCartItem,
  mockCreateNegotiationSessionId,
  mockFrom,
  mockGetUser,
  mockInsert,
  mockLaunchImageLibraryAsync,
  mockUploadNegotiationEvidence,
  renderController,
};
