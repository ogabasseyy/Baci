// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { batch, feeds, items } from './jumia-cached-history-panel.test-support';
import {
  channels,
  findTrigger,
  firstMerchant,
  historyPath,
  saved,
  syntheticFetch,
  trigger,
} from './jumia-history-disclosure.test-support';

it.each([
  'initial connection load',
  'connection retry',
] as const)('keeps selected history through a delayed %s without repeating its reads', async (scenario) => {
  const pending = Promise.withResolvers<Response>();
  const connect = vi.fn(() => pending.promise);
  if (scenario === 'connection retry') {
    connect.mockResolvedValueOnce(new Response(null, { status: 503 }));
  }
  const { history } = syntheticFetch(
    (url) =>
      url.pathname === historyPath
        ? saved()
        : Response.json(
            url.searchParams.get('section') === 'items' ? items : feeds
          ),
    connect
  );
  const user = userEvent.setup();
  render(channels(firstMerchant));

  const disclosure = await findTrigger();
  expect(history).not.toHaveBeenCalled();
  await user.click(disclosure);
  await user.click(
    await screen.findByRole('button', { name: `Select batch ${batch.id}` })
  );
  const receipt = await screen.findByText('Saved feed receipt: saved-receipt');
  expect(history).toHaveBeenCalledTimes(3);

  if (scenario === 'connection retry') {
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(connect).toHaveBeenCalledTimes(2);
  }
  expect(screen.getByRole('img', { name: 'Loading' })).toBeInTheDocument();
  expect(
    screen.queryByRole('heading', { name: 'Marketplaces' })
  ).not.toBeInTheDocument();
  expect(trigger()).toBe(disclosure);
  expect(disclosure).toHaveAttribute('aria-expanded', 'true');
  expect(receipt).toBeInTheDocument();

  await act(async () => pending.resolve(Response.json({ integrations: [] })));
  expect(
    screen.getByRole('heading', { name: 'Marketplaces' })
  ).toBeInTheDocument();
  expect(trigger()).toBe(disclosure);
  expect(disclosure).toHaveAttribute('aria-expanded', 'true');
  expect(receipt).toBeInTheDocument();
  expect(history).toHaveBeenCalledTimes(3);
});
