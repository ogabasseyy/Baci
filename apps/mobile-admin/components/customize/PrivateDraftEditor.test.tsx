import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('./StorefrontCanvas', () => ({ canvasOrigin: () => '' }));
vi.mock('react-native', async () => {
  const { createCustomizeReactNativeMock } = await import(
    './customize-test-react-native.mock'
  );
  const m = createCustomizeReactNativeMock({ includePressable: true });
  return {
    ...m,
    ScrollView: m.View,
    Image: () => null,
    ActivityIndicator: () => null,
    TextInput: ({ value }: { value: string }) => (
      <input readOnly value={value} />
    ),
  };
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { DraftSelector } from './DraftSelector';

vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'synthetic' }));
vi.mock('expo-router', () => ({ Stack: { Screen: () => null } }));
vi.mock('@/lib/api-client', () => ({ apiClient: vi.fn() }));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock('./CustomizeViewModeToggle', () => ({
  CustomizeViewModeToggle: () => null,
}));
it('selects a saved private page without writing or starting AI', async () => {
  const client = new QueryClient();
  vi.mocked(apiClient)
    .mockResolvedValueOnce({
      draft: {
        version: 11,
        title: 'Home',
        paths: ['/pages/qa'],
        pages: { '/pages/qa': { title: 'Saved', design: null } },
      },
    })
    .mockResolvedValueOnce({ isDefault: true, canEdit: true });
  render(
    <QueryClientProvider client={client}>
      <DraftSelector merchantId="qa">Template</DraftSelector>
    </QueryClientProvider>
  );
  fireEvent.click(await screen.findByText('qa'));
  expect(screen.getByDisplayValue('Saved')).toBeTruthy();
  expect(apiClient).toHaveBeenCalledTimes(2);
  client.clear();
});
