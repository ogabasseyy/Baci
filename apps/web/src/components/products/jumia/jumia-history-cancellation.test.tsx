// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JumiaHistoryCancellation } from './jumia-history-cancellation';

const scope = {
  merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  batchId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
};
const whole = 'Cancel export batch';
const unsent = 'Cancel unsent items';
const wire = { batchId: scope.batchId, status: 'cancelled', cancelledItems: 5 };
const fetcher = vi.fn<typeof fetch>();
const onInvalidate = vi.fn();

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

describe('unmounted Jumia history cancellation controls', () => {
  beforeEach(() => {
    fetcher.mockReset();
    onInvalidate.mockReset();
    vi.stubGlobal('fetch', fetcher);
    // biome-ignore lint/suspicious/noDocumentCookie: Synthetic CSRF cookie for the genuine API client.
    document.cookie = 'csrf-token=synthetic-token; path=/';
  });

  afterEach(() => {
    // biome-ignore lint/suspicious/noDocumentCookie: Remove the synthetic cookie between tests.
    document.cookie = 'csrf-token=; Max-Age=0; path=/';
    vi.unstubAllGlobals();
  });

  it('does not mutate on mount, opening confirmation, or dismissing it', () => {
    render(<JumiaHistoryCancellation {...scope} onInvalidate={onInvalidate} />);
    expect(fetcher).not.toHaveBeenCalled();

    click(whole);
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/cannot recall/i);
    expect(fetcher).not.toHaveBeenCalled();

    click('Keep export unchanged');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
    expect(onInvalidate).not.toHaveBeenCalled();
  });

  it('blocks duplicate confirmation while pending and invalidates the matched scope once', async () => {
    const pending = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(pending.promise);
    render(<JumiaHistoryCancellation {...scope} onInvalidate={onInvalidate} />);

    click(whole);
    const confirm = screen.getByRole('button', {
      name: `Confirm ${whole.toLowerCase()}`,
    });
    await act(async () => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });
    expect(screen.getByRole('status')).toHaveTextContent(/pending/i);
    expect(screen.getByRole('button', { name: unsent })).toBeDisabled();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(onInvalidate).not.toHaveBeenCalled();

    await act(async () => pending.resolve(Response.json(wire)));
    expect(screen.getByRole('status')).toHaveTextContent(/saved total.*5/i);
    expect(onInvalidate).toHaveBeenCalledExactlyOnceWith(scope);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('requires new confirmation before cancelling unsent work after a whole-batch conflict', async () => {
    fetcher
      .mockResolvedValueOnce(
        Response.json(
          { error: 'Batch has attempted feed work; use cancel-unsent' },
          { status: 409 }
        )
      )
      .mockResolvedValueOnce(
        Response.json({
          ...wire,
          status: 'submission_unknown',
          cancelledItems: 0,
        })
      );
    render(<JumiaHistoryCancellation {...scope} onInvalidate={onInvalidate} />);

    click(whole);
    click('Confirm cancel export batch');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /attempted feed work/i
    );
    expect(onInvalidate).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce();

    click(unsent);
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
      /attempted.*unchanged/i
    );
    expect(fetcher).toHaveBeenCalledOnce();
    click('Confirm cancel unsent items');

    expect(await screen.findByText(/saved total.*0/i)).toBeInTheDocument();
    expect(fetcher.mock.calls[1]?.[0]).toMatch(/\/cancel-unsent$/);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(onInvalidate).toHaveBeenCalledExactlyOnceWith(scope);
  });

  it('does not invalidate or offer either mutation after a mismatched response', async () => {
    fetcher.mockResolvedValueOnce(
      Response.json({ ...wire, batchId: scope.merchantId })
    );
    render(<JumiaHistoryCancellation {...scope} onInvalidate={onInvalidate} />);

    click(whole);
    click('Confirm cancel export batch');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /could not confirm.*refresh saved history/i
    );
    expect(screen.getByRole('button', { name: whole })).toBeDisabled();
    expect(screen.getByRole('button', { name: unsent })).toBeDisabled();
    expect(onInvalidate).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('drops confirmation on selection change and does not replay an interrupted request on return', async () => {
    const pending = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(pending.promise);
    const other = {
      ...scope,
      merchantId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    };
    const { rerender } = render(
      <JumiaHistoryCancellation {...scope} onInvalidate={onInvalidate} />
    );

    click(whole);
    rerender(
      <JumiaHistoryCancellation {...other} onInvalidate={onInvalidate} />
    );
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();

    click(unsent);
    await act(async () => click('Confirm cancel unsent items'));
    expect(fetcher).toHaveBeenCalledOnce();
    rerender(
      <JumiaHistoryCancellation {...scope} onInvalidate={onInvalidate} />
    );
    expect(screen.getByRole('button', { name: whole })).toBeEnabled();

    await act(async () => pending.resolve(Response.json(wire)));
    expect(onInvalidate).not.toHaveBeenCalled();
    rerender(
      <JumiaHistoryCancellation {...other} onInvalidate={onInvalidate} />
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /could not confirm/i
    );
    expect(screen.getByRole('button', { name: unsent })).toBeDisabled();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('does not offer mutations without both valid IDs', () => {
    const { rerender } = render(
      <JumiaHistoryCancellation
        {...scope}
        batchId="invalid"
        onInvalidate={onInvalidate}
      />
    );
    expect(
      screen.queryByRole('button', { name: whole })
    ).not.toBeInTheDocument();
    rerender(
      <JumiaHistoryCancellation
        {...scope}
        merchantId={null}
        onInvalidate={onInvalidate}
      />
    );
    expect(
      screen.queryByRole('button', { name: unsent })
    ).not.toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
