import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { buildPdfContentDisposition } from '@/lib/download-filename';
import { AccountDocumentDownload } from './account-document-download';

const href = '/api/storefront/account/orders/order-1/receipt?merchantSlug=shop';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the shopper on the page after an error and retries the same protected PDF URL', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response('Internal details', { status: 500 }))
    .mockResolvedValueOnce(
      new Response('%PDF-1.4', {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': buildPdfContentDisposition('receipt', 'É-100'),
        },
      })
    );
  vi.stubGlobal('fetch', fetch);
  const createObjectURL = vi.fn(() => 'blob:document');
  class TestURL extends URL {}
  vi.stubGlobal(
    'URL',
    Object.assign(TestURL, { createObjectURL, revokeObjectURL: vi.fn() })
  );
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {});

  render(
    <AccountDocumentDownload href={href}>
      Download receipt
    </AccountDocumentDownload>
  );
  const download = screen.getByRole('link', { name: 'Download receipt' });
  expect(download).toHaveAttribute('href', href);
  expect(fireEvent.click(download)).toBe(false);
  expect(await screen.findByRole('alert')).toHaveTextContent('Try again');
  expect(screen.queryByText('Internal details')).not.toBeInTheDocument();
  expect(click).not.toHaveBeenCalled();

  fireEvent.click(download);
  await waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect(click.mock.contexts[0]).toHaveAttribute(
    'download',
    'receipt-É-100.pdf'
  );
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    href,
    expect.objectContaining({ credentials: 'same-origin' })
  );
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('rejects a non-PDF success response and leaves native modified clicks available', async () => {
  const fetch = vi.fn().mockResolvedValue(
    new Response('<html>Sign in</html>', {
      headers: { 'Content-Type': 'text/html' },
    })
  );
  vi.stubGlobal('fetch', fetch);
  render(
    <AccountDocumentDownload href={href}>
      Download receipt
    </AccountDocumentDownload>
  );
  const download = screen.getByRole('link', { name: 'Download receipt' });
  const preventNavigation = vi.fn((event: Event) => event.preventDefault());
  document.addEventListener('click', preventNavigation, { once: true });
  fireEvent.click(download, { metaKey: true });
  expect(preventNavigation).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();

  fireEvent.click(download);
  expect(await screen.findByRole('alert')).toHaveTextContent('Try again');
});
