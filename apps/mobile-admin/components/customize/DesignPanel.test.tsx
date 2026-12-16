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
    TextInput: ({
      value,
      onChangeText,
    }: {
      value: string;
      onChangeText: (v: string) => void;
    }) => (
      <input value={value} onChange={(e) => onChangeText(e.target.value)} />
    ),
  };
});

import { apiClient } from '@/lib/api-client';
import { DesignPanel } from './DesignPanel';

vi.mock('@/lib/api-client', () => ({ apiClient: vi.fn() }));
vi.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: async () => ({ canceled: false, assets: [{}] }),
}));
it('selects a layout and rejects a missing image before upload', async () => {
  const change = vi.fn();
  render(
    <DesignPanel
      target="custom"
      merchantId="qa"
      value={null}
      onChange={change}
    />
  );
  fireEvent.click(screen.getByText('Editorial'));
  expect(change).toHaveBeenCalledWith(
    expect.objectContaining({ layout: 'editorial' })
  );
  fireEvent.click(screen.getByText('Upload banner'));
  await screen.findByText(/under 2 MB/);
  expect(apiClient).not.toHaveBeenCalled();
});
