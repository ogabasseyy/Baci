import '@/components/customize/editor-test-setup';
import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CustomizeScreen from '@/app/(admin)/customize';
import { mocks } from '@/components/customize/editor-test-setup';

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
