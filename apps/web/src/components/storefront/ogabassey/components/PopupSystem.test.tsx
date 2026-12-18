import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cart = vi.hoisted(() => ({ isCartOpen: false }));
vi.mock('@/hooks/cart', () => ({ useCartSafe: () => cart }));

const merchant = vi.hoisted(() => ({
  id: 'ef3bb9e1-71dc-4b36-bc47-10696707e696' as string | undefined,
}));
vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () => ({ merchant }),
}));

import { PopupSystem } from './PopupSystem';

describe('PopupSystem', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    cart.isCartOpen = false;
    merchant.id = 'ef3bb9e1-71dc-4b36-bc47-10696707e696';
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('does not show the newsletter on a passive timer alone', () => {
    render(<PopupSystem />);

    act(() => {
      vi.advanceTimersByTime(4000);
    });

    expect(
      screen.queryByRole('heading', { name: 'Join Ogabassey' })
    ).not.toBeInTheDocument();
  });

  it('shows the newsletter after user engagement and the configured delay', async () => {
    render(<PopupSystem />);

    fireEvent.pointerDown(window);

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      vi.advanceTimersByTime(3999);
    });

    expect(
      screen.queryByRole('heading', { name: 'Join Ogabassey' })
    ).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });

    expect(
      screen.getByRole('dialog', { name: 'Join Ogabassey' })
    ).toHaveAttribute('aria-modal', 'true');
  });

  it('delivers positioning styles with the deferred dialog', () => {
    render(<PopupSystem />);
    engage();

    const dialog = screen.getByRole('dialog');
    expect(getComputedStyle(dialog).position).toBe('fixed');
    expect(getComputedStyle(dialog).borderRadius).toBe('1.25rem');
    const backdrop = dialog.previousElementSibling as HTMLElement;
    expect(Number(getComputedStyle(backdrop).zIndex)).toBeGreaterThan(90);
    expect(Number(getComputedStyle(dialog).zIndex)).toBeGreaterThanOrEqual(
      Number(getComputedStyle(backdrop).zIndex)
    );
  });

  it('keeps the newsletter dismissal behavior without showing the sponsored popup', async () => {
    render(<PopupSystem />);

    fireEvent.pointerDown(window);

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      vi.advanceTimersByTime(4000);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Close newsletter' }));

    act(() => {
      vi.advanceTimersByTime(10000);
    });

    expect(screen.queryByText('Sponsored')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Join Ogabassey' })
    ).not.toBeInTheDocument();
  });

  it('starts the 4s newsletter delay immediately when mounted with initialEngaged', () => {
    render(<PopupSystem initialEngaged />);

    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(
      screen.queryByRole('heading', { name: 'Join Ogabassey' })
    ).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(
      screen.getByRole('heading', { name: 'Join Ogabassey' })
    ).toBeInTheDocument();
  });

  it('waits until the open category menu closes', () => {
    function Storefront({ menuOpen }: { menuOpen: boolean }) {
      return (
        <>
          <header className="ogabassey-navbar">
            <button
              type="button"
              aria-expanded={menuOpen}
              aria-controls="category-menu"
            >
              Shop by Category
            </button>
            {menuOpen && <div id="category-menu" />}
          </header>
          <PopupSystem />
        </>
      );
    }
    const view = render(<Storefront menuOpen />);

    engage();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    view.rerender(<Storefront menuOpen={false} />);
    act(() => vi.advanceTimersByTime(4000));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('waits for the shopper’s activated chat to finish loading and close', () => {
    function Storefront({ loading, open }: { loading: boolean; open?: boolean }) {
      return (
        <>
          <button type="button" data-chat-loading={loading || undefined}>
            Open AI chat assistant
          </button>
          {open && <div role="dialog" aria-label="Ogabassey AI" />}
          <PopupSystem />
        </>
      );
    }
    const view = render(<Storefront loading />);

    engage();
    const newsletter = () =>
      screen.queryByRole('dialog', { name: 'Join Ogabassey' });
    expect(newsletter()).not.toBeInTheDocument();

    view.rerender(<Storefront loading={false} open />);
    act(() => vi.advanceTimersByTime(4000));
    expect(newsletter()).not.toBeInTheDocument();

    view.rerender(<Storefront loading={false} />);
    act(() => vi.advanceTimersByTime(4000));
    expect(newsletter()).toBeInTheDocument();
  });

  it('waits for the cart sidebar to close', () => {
    cart.isCartOpen = true;
    const view = render(<PopupSystem />);
    engage();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    cart.isCartOpen = false;
    view.rerender(<PopupSystem />);
    act(() => vi.advanceTimersByTime(4000));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('waits while another dialog is open', () => {
    render(
      <>
        <div role="dialog" aria-label="Cart" />
        <PopupSystem />
      </>
    );

    engage();
    expect(
      screen.queryByRole('dialog', { name: 'Join Ogabassey' })
    ).not.toBeInTheDocument();
  });

  it('requires a merchant before showing the form', () => {
    merchant.id = undefined;
    render(<PopupSystem />);
    engage();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('focuses the close button, restores prior focus on Escape, and honors dismissal', () => {
    const launch = render(
      <>
        <button type="button">Browse phones</button>
        <PopupSystem />
      </>
    );
    const browse = screen.getByRole('button', { name: 'Browse phones' });
    browse.focus();
    engage();
    expect(
      screen.getByRole('button', { name: 'Close newsletter' })
    ).toHaveFocus();
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: 'Escape',
    });
    act(() => vi.advanceTimersByTime(1));
    expect(browse).toHaveFocus();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    launch.unmount();

    render(<PopupSystem />);
    engage();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    vi.setSystemTime(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const retried = render(<PopupSystem />);
    engage();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    retried.unmount();
  });

  it.each([
    '',
    'invalid',
    'a@localhost',
  ])('does not submit invalid email %j', async (email) => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    render(<PopupSystem />);
    engage();
    const field = screen.getByRole('textbox', { name: 'Email address' });
    expect(field).toBeRequired();
    fireEvent.change(field, { target: { value: email } });
    await act(async () => {
      fireEvent.submit(field.closest('form') as HTMLFormElement);
    });
    expect(request).not.toHaveBeenCalled();
  });

  it('submits once, confirms the subscription and suppresses repeat prompts for this merchant', async () => {
    let respond!: (response: Response) => void;
    const request = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          respond = resolve;
        })
    );
    vi.stubGlobal('fetch', request);
    const view = render(<PopupSystem />);
    engage();
    const field = screen.getByRole('textbox', { name: 'Email address' });
    fireEvent.change(field, {
      target: { value: 'newsletter@example.invalid' },
    });
    const form = field.closest('form') as HTMLFormElement;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(request).toHaveBeenCalledExactlyOnceWith(
      '/api/newsletter/subscribe',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'newsletter@example.invalid',
          merchantId: merchant.id,
          source: 'popup',
        }),
      }
    );
    expect(screen.getByRole('button', { name: 'Subscribing…' })).toBeDisabled();
    expect(screen.queryByText('You’re subscribed.')).not.toBeInTheDocument();

    await act(async () => respond(Response.json({ success: true })));
    expect(screen.getByRole('status')).toHaveTextContent('You’re subscribed.');
    expect(screen.getByRole('button', { name: 'Done' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    view.unmount();

    const sameMerchant = render(<PopupSystem />);
    engage();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    sameMerchant.unmount();

    merchant.id = '1cc39b2e-783f-440e-9ccb-f8c375c5f730';
    render(<PopupSystem />);
    engage();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it.each([
    [
      'HTTP error',
      () =>
        Promise.resolve(
          Response.json({ error: 'private error' }, { status: 500 })
        ),
    ],
    ['network failure', () => Promise.reject(new Error('private error'))],
    [
      'unexpected payload',
      () => Promise.resolve(Response.json({ success: false })),
    ],
    [
      'unexpected non-JSON response',
      () => Promise.resolve(new Response('private error')),
    ],
  ])('keeps the email and lets the shopper retry after %s', async (_name, firstResponse) => {
    const request = vi
      .fn<() => Promise<Response>>()
      .mockImplementationOnce(firstResponse)
      .mockResolvedValueOnce(Response.json({ success: true }));
    vi.stubGlobal('fetch', request);
    render(<PopupSystem />);
    engage();
    const field = screen.getByRole('textbox', { name: 'Email address' });
    fireEvent.change(field, {
      target: { value: 'newsletter@example.invalid' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Please try again');
    expect(screen.queryByText('private error')).not.toBeInTheDocument();
    expect(field).toHaveValue('newsletter@example.invalid');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }));
    });
    expect(screen.getByRole('status')).toHaveTextContent('You’re subscribed.');
  });
});

function engage() {
  fireEvent.pointerDown(window);
  act(() => vi.advanceTimersByTime(4000));
}
