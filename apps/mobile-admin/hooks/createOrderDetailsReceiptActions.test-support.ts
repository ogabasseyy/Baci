import { vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  printToFileAsync: vi.fn(),
  resolveVirtualAccount: vi.fn(),
  shareAsync: vi.fn(),
}));

export { mocks };

vi.mock('react-native', () => ({
  StatusBar: () => null,
  Alert: { alert: vi.fn() },
}));

vi.mock('@/lib/query-client', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return { queryClient: new QueryClient() };
});

vi.mock('@/lib/api-client', () => ({ apiClient: vi.fn() }));
vi.mock('./resolveOrderReceiptLogo', () => ({
  resolveOrderReceiptLogo: async () => ({ logoUrl: null }),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: mocks.from,
  },
}));

vi.mock('./resolveOrderReceiptVirtualAccount', () => ({
  resolveOrderReceiptVirtualAccount: mocks.resolveVirtualAccount,
}));

vi.mock('expo-print', () => ({
  printToFileAsync: (...args: unknown[]) => mocks.printToFileAsync(...args),
}));

vi.mock('expo-sharing', () => ({
  shareAsync: (...args: unknown[]) => mocks.shareAsync(...args),
}));

vi.mock('expo-file-system', () => ({
  File: class MockFile {
    exists = false;
    type = 'application/pdf';
    uri: string;

    constructor(uri: string) {
      this.uri = uri;
    }

    delete() {
      this.exists = false;
    }

    move(
      destination: { uri?: string } | string,
      _options?: { overwrite?: boolean }
    ) {
      this.uri =
        typeof destination === 'string'
          ? destination
          : (destination.uri ?? this.uri);
    }
  },
}));

export function resetReceiptActionMocks() {
  vi.clearAllMocks();
  mocks.resolveVirtualAccount.mockResolvedValue(null);
  mocks.from.mockReturnValue({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      }),
    }),
  });
  mocks.printToFileAsync.mockResolvedValue({
    uri: 'file:///tmp/receipt.pdf',
  });
  mocks.shareAsync.mockResolvedValue(undefined);
}
