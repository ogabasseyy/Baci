import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockSaveSettings = vi.fn();
const mockToast = vi.fn();
let mockSettings: {
  ga4_api_secret: string | null;
  ga4_api_secret_configured: boolean;
  google_analytics_id: string | null;
} | null = null;

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock('@/hooks/use-integration-settings', () => ({
  useIntegrationSettings: () => ({
    hasMerchant: true,
    isLoading: false,
    saveSettings: mockSaveSettings,
    settings: mockSettings,
  }),
}));

import GoogleAnalyticsPage from './page';

describe('GoogleAnalyticsPage dashboard integration', () => {
  beforeEach(() => {
    mockSaveSettings.mockReset();
    mockSaveSettings.mockResolvedValue(undefined);
    mockToast.mockReset();
    mockSettings = {
      ga4_api_secret: null,
      ga4_api_secret_configured: false,
      google_analytics_id: null,
    };
  });

  it('trims valid G- Measurement IDs and extracts IDs from pasted Google tag snippets without firing duplicate toasts', async () => {
    render(<GoogleAnalyticsPage />);

    const input = screen.getByLabelText(/Measurement ID/i);
    fireEvent.change(input, {
      target: {
        value:
          '<!-- Google tag (gtag.js) --><script async src="https://www.googletagmanager.com/gtag/js?id=G-9Z8Y7X6W5V"></script>',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(mockSaveSettings).toHaveBeenCalledWith({
        google_analytics_id: 'G-9Z8Y7X6W5V',
      });
    });
    // `useIntegrationSettings.saveSettings` owns the success toast; the form wrapper must not double-toast.
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('blocks invalid legacy UA- or malformed Measurement IDs with a clear validation message while preserving any entered API secret', async () => {
    render(<GoogleAnalyticsPage />);

    const input = screen.getByLabelText(/Measurement ID/i);
    const secretInput = screen.getByLabelText(/API Secret/i);
    fireEvent.change(input, { target: { value: 'UA-12345678-1' } });
    fireEvent.change(secretInput, {
      target: { value: 'mp-secret-token-123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /valid Google tag ID/i
    );
    expect(mockSaveSettings).not.toHaveBeenCalled();
    expect(secretInput).toHaveValue('mp-secret-token-123');
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('disables Measurement ID editing while a save request is pending', async () => {
    let resolveSave: (() => void) | undefined;
    mockSaveSettings.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    render(<GoogleAnalyticsPage />);

    const input = screen.getByLabelText(/Measurement ID/i);
    fireEvent.change(input, { target: { value: 'G-PENDING123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(input).toBeDisabled();

    resolveSave?.();
    await waitFor(() => {
      expect(input).not.toBeDisabled();
    });
  });

  it('allows clearing a saved Measurement ID cleanly', async () => {
    mockSettings = {
      ga4_api_secret: null,
      ga4_api_secret_configured: false,
      google_analytics_id: 'G-EXISTING12',
    };

    render(<GoogleAnalyticsPage />);

    fireEvent.click(
      screen.getByRole('button', { name: /Remove Measurement ID/i })
    );

    await waitFor(() => {
      expect(mockSaveSettings).toHaveBeenCalledWith({
        google_analytics_id: null,
      });
    });
  });
});
