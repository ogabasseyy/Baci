import './santa-chat-dialog.test-support';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SantaChatDialog } from './santa-chat-dialog';
import { makeStreamingResponse } from './santa-chat-dialog.test-support';

describe('SantaChatDialog email capture', () => {
  beforeEach(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('captures customer email, subscribes with santa source, and forwards it to Santa chat', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/newsletter/subscribe') {
        return Promise.resolve(
          new Response(JSON.stringify({ success: true }), { status: 200 })
        );
      }
      if (url === '/api/chat/santa') {
        return Promise.resolve(makeStreamingResponse('Ho ho ho!', 'ogabassey'));
      }
      return Promise.reject(new Error(`Unexpected fetch URL: ${url}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<SantaChatDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Start chat' }));

    const emailInput = screen.getByLabelText(
      /get your santa deal & holiday updates by email/i
    );
    fireEvent.change(emailInput, { target: { value: 'Festive@Example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/newsletter/subscribe',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"source":"santa"'),
        })
      );
    });

    expect(
      await screen.findByText(
        /santa will keep your deal handy at festive@example.com/i
      )
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send wish' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/chat/santa',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining(
            '"customerEmail":"festive@example.com"'
          ),
        })
      );
    });
  });
});
