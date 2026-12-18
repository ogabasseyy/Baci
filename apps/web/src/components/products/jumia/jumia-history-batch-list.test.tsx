// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeJumiaProductExportBatchCursor } from '@/schemas/jumia/product-export-batch-control';
import { JumiaHistoryBatchList } from './jumia-history-batch-list';

const merchantId = '10000000-0000-4000-8000-000000000001';
const otherMerchant = '20000000-0000-4000-8000-000000000002';
const batch = {
  id: '30000000-0000-4000-8000-000000000003',
  status: 'completed',
  totalItems: 3,
  cancelledItems: 1,
  businessClientCode: 'client-ng',
  countryCode: 'NG',
  integrationId: '40000000-0000-4000-8000-000000000004',
  createdAt: '2026-12-02T21:00:00.123456+00:00',
  updatedAt: '2026-12-02T21:00:01.234567+00:00',
};
const firstBatches = [
  ...Array.from({ length: 24 }, (_, index) => ({
    ...batch,
    id: `30000000-0000-4000-8000-${String(27 - index).padStart(12, '0')}`,
  })),
  batch,
];
const nextCursor = encodeJumiaProductExportBatchCursor(
  { kind: 'list', merchantId },
  batch
);
const newest = { batches: firstBatches, nextCursor };
const later = {
  ...batch,
  id: '30000000-0000-4000-8000-000000000002',
  createdAt: '2026-12-02T22:00:00.123456+01:00',
};
const fetchMock = vi.fn<typeof fetch>();
const selection = vi.fn<(batchId: string) => void>();
const mount = (id: string | null = merchantId) =>
  render(<JumiaHistoryBatchList merchantId={id} onSelect={selection} />);
const selectButton = (id = batch.id) =>
  screen.getByRole('button', { name: `Select batch ${id}` });
const requestQuery = (index: number) =>
  new URL(String(fetchMock.mock.calls[index]?.[0]), 'http://localhost')
    .searchParams;
const respond = (value: unknown, status = 200) =>
  Response.json(value, { status });

beforeEach(() => {
  fetchMock.mockReset();
  selection.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('JumiaHistoryBatchList', () => {
  it.each([
    null,
    '',
    'not/a-merchant',
  ])('makes no requests without a valid merchant: %s', (id) => {
    mount(id);
    expect(screen.getByRole('status')).toHaveTextContent(/select a merchant/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders exact R2 cached metadata and selects only the requested batch via keyboard', async () => {
    fetchMock.mockResolvedValueOnce(
      respond({ batches: [batch], nextCursor: null })
    );
    mount();
    expect(screen.getByRole('status')).toHaveTextContent(/loading/i);

    const button = await screen.findByRole('button', {
      name: `Select batch ${batch.id}`,
    });
    const picker = screen.getByRole('region', {
      name: 'Jumia saved export batches',
    });
    expect(picker).toHaveTextContent(/cached status\s*completed/i);
    expect(picker).toHaveTextContent(
      /cached destination\s*NG\s*·\s*client-ng/i
    );
    expect(picker).toHaveTextContent(/original items\s*3/i);
    expect(picker).toHaveTextContent(/cancelled items\s*1/i);
    expect(picker).toHaveTextContent(`Cached created${batch.createdAt}`);
    expect(picker).toHaveTextContent(`Cached updated${batch.updatedAt}`);
    expect(picker).toHaveTextContent(
      /not a live confirmation of Jumia approval/i
    );
    expect(picker).not.toHaveTextContent(/\bapproved\b/i);
    expect(selection).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      `/api/marketplace/jumia/products/export-batches?merchantId=${merchantId}&limit=25`,
      expect.objectContaining({
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
      })
    );

    await userEvent.tab();
    expect(button).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(selection).toHaveBeenCalledExactlyOnceWith(batch.id);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('fetches only the manually requested next page and lets the user return to newest', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(newest))
      .mockResolvedValueOnce(respond({ batches: [later], nextCursor: null }))
      .mockResolvedValueOnce(respond(newest));
    mount();
    await screen.findByRole('button', { name: `Select batch ${batch.id}` });
    expect(fetchMock).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(requestQuery(1).get('cursor')).toBe(nextCursor);
    expect(requestQuery(1).get('merchantId')).toBe(merchantId);
    await screen.findByRole('button', { name: `Select batch ${later.id}` });
    expect(
      screen.queryByRole('button', { name: `Select batch ${batch.id}` })
    ).not.toBeInTheDocument();
    const end = screen.getByRole('button', { name: 'Next page' });
    expect(end).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(end);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: 'Back to newest' }));
    expect(requestQuery(2).has('cursor')).toBe(false);
    await screen.findByRole('button', { name: `Select batch ${batch.id}` });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('reports an empty response without making another request', async () => {
    fetchMock.mockResolvedValueOnce(respond({ batches: [], nextCursor: null }));
    mount();
    expect(
      await screen.findByText(/no saved export batches/i)
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('only retries a failed continuation explicitly, as the same safe GET', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(newest))
      .mockResolvedValueOnce(respond({ error: 'private upstream error' }, 503))
      .mockResolvedValueOnce(respond({ batches: [later], nextCursor: null }));
    mount();
    await screen.findByRole('button', { name: `Select batch ${batch.id}` });
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByRole('alert')).not.toHaveTextContent(
      'private upstream error'
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fireEvent.click(
      screen.getByRole('button', { name: 'Retry saved batches' })
    );
    expect(fetchMock.mock.calls[2]?.[0]).toBe(fetchMock.mock.calls[1]?.[0]);
    expect(fetchMock.mock.calls[2]?.[1]?.method).toBe('GET');
    await screen.findByRole('button', { name: `Select batch ${later.id}` });
  });

  it('clears rows and selection on access denial without retrying or surfacing the response body', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(newest))
      .mockResolvedValueOnce(
        respond({ error: 'private permission data' }, 403)
      );
    mount();
    const old = await screen.findByRole('button', {
      name: `Select batch ${batch.id}`,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /unavailable for this merchant/i
    );
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /retry/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('private permission data')
    ).not.toBeInTheDocument();
    fireEvent.click(old);
    expect(selection).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('withholds invalid collection responses, including invalid selectable IDs', async () => {
    fetchMock.mockResolvedValueOnce(
      respond({ batches: [{ ...batch, id: 'not-a-uuid' }], nextCursor: null })
    );
    mount();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /invalid saved batch response/i
    );
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(selection).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('does not offer retry for a server-rejected collection cursor', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(newest))
      .mockResolvedValueOnce(
        respond({ error: 'Invalid query parameters' }, 400)
      );
    mount();
    await screen.findByRole('button', { name: `Select batch ${batch.id}` });
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /invalid saved batch response/i
    );
    expect(
      screen.queryByRole('button', { name: /retry/i })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Back to newest' })
    ).toHaveAttribute('aria-disabled', 'false');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('removes visible rows before the new merchant layout effects run', async () => {
    fetchMock.mockResolvedValueOnce(
      respond({ batches: [batch], nextCursor: null })
    );
    fetchMock.mockReturnValueOnce(Promise.withResolvers<Response>().promise);
    const onCommit = vi.fn<(id: string, oldRowPresent: boolean) => void>();
    function Scene({ id }: { id: string }) {
      useLayoutEffect(() => {
        onCommit(
          id,
          !!screen.queryByRole('button', { name: `Select batch ${batch.id}` })
        );
      }, [id]);
      return <JumiaHistoryBatchList merchantId={id} onSelect={selection} />;
    }
    const { rerender } = render(<Scene id={merchantId} />);
    const old = await screen.findByRole('button', {
      name: `Select batch ${batch.id}`,
    });

    rerender(<Scene id={otherMerchant} />);
    expect(onCommit).toHaveBeenLastCalledWith(otherMerchant, false);
    expect(screen.getByRole('status')).toHaveTextContent(/loading/i);
    fireEvent.click(old);
    expect(selection).not.toHaveBeenCalled();
  });

  it('clears on the merchant commit and ignores old rows and the late request even after switching back', async () => {
    const late = Promise.withResolvers<Response>();
    fetchMock
      .mockResolvedValueOnce(respond(newest))
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(respond({ batches: [], nextCursor: null }))
      .mockResolvedValueOnce(respond({ batches: [batch], nextCursor: null }));
    const observed = vi.fn<(id: string, present: boolean) => void>();
    function Scene({ id }: { id: string }) {
      useLayoutEffect(() => {
        observed(id, !!screen.queryByText('client-ng', { exact: false }));
      }, [id]);
      return <JumiaHistoryBatchList merchantId={id} onSelect={selection} />;
    }
    const { rerender } = render(<Scene id={merchantId} />);
    const old = await screen.findByRole('button', {
      name: `Select batch ${batch.id}`,
    });

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
      expect(old).toBeInTheDocument();
      fireEvent.click(old);
    });
    rerender(<Scene id={otherMerchant} />);
    expect(observed).toHaveBeenLastCalledWith(otherMerchant, false);
    expect(fetchMock.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    expect(requestQuery(2).get('merchantId')).toBe(otherMerchant);
    fireEvent.click(old);
    expect(selection).not.toHaveBeenCalled();
    await screen.findByText(/no saved export batches/i);

    rerender(<Scene id={merchantId} />);
    await screen.findByRole('button', { name: `Select batch ${batch.id}` });
    await act(async () =>
      late.resolve(respond({ batches: [later], nextCursor: null }))
    );
    expect(
      screen.queryByRole('button', { name: `Select batch ${later.id}` })
    ).not.toBeInTheDocument();
    fireEvent.click(selectButton());
    expect(selection).toHaveBeenCalledExactlyOnceWith(batch.id);
  });
});
