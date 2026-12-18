// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { batch, feeds, items } from './jumia-cached-history-panel.test-support';
import {
  channels,
  connectPath,
  disclosureName,
  findTrigger,
  firstMerchant,
  historyPath,
  regionName,
  saved,
  syntheticFetch,
  trigger,
} from './jumia-history-disclosure.test-support';

const secondMerchant = '10000000-0000-4000-8000-000000000112';
const secondBatch = '30000000-0000-4000-8000-000000000112';

describe('Channels Jumia submission history disclosure', () => {
  it('opens by keyboard from a collapsed, request-free state even with no active integration', async () => {
    const { fetcher, history } = syntheticFetch();
    const user = userEvent.setup();
    render(channels(firstMerchant));

    const disclosure = await findTrigger();
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByRole('region', { name: regionName })
    ).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      `${connectPath}?merchantId=${firstMerchant}`
    );
    expect(history).not.toHaveBeenCalled();

    screen.getByRole('button', { name: 'Connect' }).focus();
    await user.tab();
    expect(disclosure).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    const region = await screen.findByRole('region', { name: regionName });
    expect(
      await within(region).findByRole('button', {
        name: `Select batch ${batch.id}`,
      })
    ).toBeInTheDocument();
    expect(history).toHaveBeenCalledExactlyOnceWith(
      new URL(
        `${historyPath}?merchantId=${firstMerchant}&limit=25`,
        'https://synthetic.example'
      ),
      expect.objectContaining({
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
      })
    );

    await user.keyboard(' ');
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByRole('region', { name: regionName })
    ).not.toBeInTheDocument();
    expect(history).toHaveBeenCalledOnce();
  });

  it.each([
    ['missing merchant', null, true, false],
    ['invalid merchant ID', 'invalid/merchant', true, false],
    ['view-only permission', firstMerchant, false, false],
    ['unsettled merchant scope', firstMerchant, true, true],
  ] as const)('does not offer history with %s', async (_, merchantId, manage, loading) => {
    const { history } = syntheticFetch();
    render(channels(merchantId, manage, loading));

    expect(
      await screen.findByRole('heading', { name: 'Marketplaces' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: disclosureName })
    ).not.toBeInTheDocument();
    expect(history).not.toHaveBeenCalled();
  });

  it('immediately hides history and rejects late reads on permission loss, then requires reopening', async () => {
    const pending = Promise.withResolvers<Response>();
    const { history } = syntheticFetch(() => pending.promise);
    const user = userEvent.setup();
    const { rerender } = render(channels(firstMerchant));
    await user.click(await findTrigger());
    await waitFor(() => expect(history).toHaveBeenCalledOnce());
    const signal = history.mock.calls[0]?.[1]?.signal;

    rerender(channels(firstMerchant, false));
    expect(
      screen.queryByRole('button', { name: disclosureName })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: regionName })
    ).not.toBeInTheDocument();
    expect(signal?.aborted).toBe(true);
    await act(async () => pending.resolve(saved()));

    rerender(channels(firstMerchant));
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByRole('button', { name: `Select batch ${batch.id}` })
    ).not.toBeInTheDocument();
    expect(history).toHaveBeenCalledOnce();
  });

  it('clears the previously visible merchant rows and only reads the next merchant after reopening', async () => {
    const { history } = syntheticFetch((url) =>
      url.searchParams.get('merchantId') === secondMerchant
        ? saved([{ ...batch, id: secondBatch }])
        : saved()
    );
    const user = userEvent.setup();
    const { rerender } = render(channels(firstMerchant));
    await user.click(await findTrigger());
    await screen.findByRole('button', { name: `Select batch ${batch.id}` });

    rerender(channels(secondMerchant));
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByRole('button', { name: `Select batch ${batch.id}` })
    ).not.toBeInTheDocument();
    expect(history).toHaveBeenCalledOnce();

    await user.click(trigger());
    await screen.findByRole('button', { name: `Select batch ${secondBatch}` });
    expect(
      history.mock.calls.map(([url]) => url.searchParams.get('merchantId'))
    ).toEqual([firstMerchant, secondMerchant]);
  });

  it('uses the existing R2 cancellation only after explicit confirmation', async () => {
    const submitted = {
      batchId: batch.id,
      status: 'cancelled',
      cancelledItems: 60,
    };
    const { history } = syntheticFetch((url, init) => {
      if (
        init?.method === 'POST' &&
        url.pathname === `${historyPath}/${batch.id}/cancel`
      ) {
        return Response.json(submitted);
      }
      if (init?.method !== 'GET') throw new Error('Unexpected mutation');
      if (url.pathname === historyPath) return saved();
      return Response.json(
        url.searchParams.get('section') === 'items' ? items : feeds
      );
    });
    const user = userEvent.setup();
    // biome-ignore lint/suspicious/noDocumentCookie: Only a synthetic CSRF token, scoped to this test.
    document.cookie = 'csrf-token=synthetic-task55; path=/';
    try {
      render(channels(firstMerchant));
      await user.click(await findTrigger());
      await user.click(
        await screen.findByRole('button', { name: `Select batch ${batch.id}` })
      );
      const cancel = screen.getByRole('button', {
        name: 'Cancel export batch',
      });
      await waitFor(() => expect(cancel).toBeEnabled());
      await user.click(cancel);
      const posts = () =>
        history.mock.calls.filter(([, init]) => init?.method === 'POST');
      expect(posts()).toHaveLength(0);
      const dialog = screen.getByRole('alertdialog');
      expect(dialog).toHaveAccessibleDescription(
        expect.stringContaining(`Batch ID: ${batch.id}`)
      );
      await user.click(
        within(dialog).getByRole('button', {
          name: 'Confirm cancel export batch',
        })
      );
      await screen.findByText(/stays locked against repeat cancellation/i);

      expect(posts()).toHaveLength(1);
      const [url, request] = posts()[0] ?? [];
      expect(url?.pathname).toBe(`${historyPath}/${batch.id}/cancel`);
      expect(request?.body).toBe(JSON.stringify({ merchantId: firstMerchant }));
      expect(
        screen.getByRole('button', { name: 'Cancel export batch' })
      ).toBeDisabled();
    } finally {
      // biome-ignore lint/suspicious/noDocumentCookie: Clear synthetic token without changing other test state.
      document.cookie = 'csrf-token=; Max-Age=0; path=/';
    }
  });
});
