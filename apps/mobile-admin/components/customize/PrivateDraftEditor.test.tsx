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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { DraftSelector } from './DraftSelector';

vi.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: async () => ({
    canceled: false,
    assets: [{ base64: 'YWJj' }],
  }),
}));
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
        paths: [
          '/pages/qa',
          '/pages/story/one',
          '/pages/Upper',
          '/pages/season.sale',
        ],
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
  expect(screen.queryByText('products')).toBeNull();
  for (const name of ['story/one', 'Upper', 'season.sale'])
    expect(screen.queryByText(name)).toBeNull();
  expect(screen.getByDisplayValue('Saved')).toBeTruthy();
  expect(apiClient).toHaveBeenCalledTimes(2);
  client.clear();
});

import { PrivateDraftEditor } from './PrivateDraftEditor';

it('requires a matching preview revision before saving a changed headline', async () => {
  const refresh = vi.fn().mockResolvedValue(undefined);
  vi.mocked(apiClient)
    .mockClear()
    .mockResolvedValueOnce({ png: 'stale', version: 2 })
    .mockResolvedValueOnce({ png: 'ok', version: 3 })
    .mockResolvedValueOnce({ version: 4 });
  render(
    <PrivateDraftEditor
      merchantId="qa"
      page="/"
      select={vi.fn()}
      refresh={refresh}
      initial={{ version: 3, title: 'Start' }}
    />
  );
  fireEvent.change(screen.getByDisplayValue('Start'), {
    target: { value: 'Changed' },
  });
  fireEvent.click(screen.getByText('Review changes'));
  await screen.findByText('Preview expired. Please retry.');
  expect(screen.queryByText('Save private draft')).toBeNull();
  fireEvent.click(screen.getByText('Retry preview'));
  fireEvent.click(await screen.findByText('Save private draft'));
  await screen.findByText(/PRIVATE DRAFT · SAVED/);
  expect(refresh).toHaveBeenCalledOnce();
  expect(apiClient).toHaveBeenLastCalledWith(
    '/api/builder/mobile-draft',
    expect.objectContaining({
      body: expect.stringContaining('"action":"save"'),
    })
  );
});
it('sends a custom rewrite only to the revision-bound owner endpoint', async () => {
  vi.mocked(apiClient)
    .mockClear()
    .mockResolvedValueOnce({
      config: {
        content: [{ type: 'Hero', props: { id: 'hero', title: 'Fresh' } }],
      },
    });
  render(
    <PrivateDraftEditor
      merchantId="qa"
      page="/"
      select={vi.fn()}
      refresh={vi.fn()}
      initial={{ version: 3, title: 'Before' }}
    />
  );
  fireEvent.change(screen.getAllByRole('textbox')[1], {
    target: { value: 'Shorter' },
  });
  fireEvent.click(screen.getByText('Rewrite headline'));
  expect(await screen.findByDisplayValue('Fresh')).toBeTruthy();
  expect(apiClient).toHaveBeenCalledWith(
    '/api/builder/mobile-draft',
    expect.objectContaining({ body: expect.stringContaining('"version":3') })
  );
});

import { act, waitFor } from '@testing-library/react';

it('does not save a snapshot captured before an upload changed the banner', async () => {
  let uploaded!: (value: { assetId: string }) => void;
  let captured!: (value: { png: string; version: number }) => void;
  const api = vi.mocked(apiClient).mockClear();
  api
    .mockReturnValueOnce(
      new Promise((r) => {
        uploaded = r;
      })
    )
    .mockReturnValueOnce(
      new Promise((r) => {
        captured = r;
      })
    )
    .mockResolvedValueOnce({ png: 'fresh', version: 3 });
  render(
    <PrivateDraftEditor
      merchantId="qa"
      page="/"
      select={vi.fn()}
      refresh={vi.fn()}
      initial={{ title: 'Start', version: 3, design: null }}
    />
  );
  fireEvent.change(screen.getByDisplayValue('Start'), {
    target: { value: 'Changed' },
  });
  fireEvent.click(screen.getByText('Design storefront'));
  fireEvent.click(screen.getByText('Upload banner'));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByText('Review changes'));
  await act(async () => uploaded({ assetId: 'a'.repeat(64) }));
  await act(async () => captured({ png: 'old', version: 3 }));
  expect(screen.queryByText('Save private draft')).toBeNull();
  fireEvent.click(screen.getByText('Retry preview'));
  expect(await screen.findByText('Save private draft')).toBeTruthy();
  expect(api).toHaveBeenLastCalledWith(
    '/api/builder/mobile-draft',
    expect.objectContaining({ body: expect.stringContaining('a'.repeat(64)) })
  );
});
