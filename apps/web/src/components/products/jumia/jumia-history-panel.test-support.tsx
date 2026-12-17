import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { batch, feeds, items } from './jumia-cached-history-panel.test-support';
import { JumiaHistoryPanel } from './jumia-history-panel';

export const path = '/api/marketplace/jumia/products/export-batches';
export const whole = 'Cancel export batch';
export const unsent = 'Cancel unsent items';

export function scope(n: number) {
  const id = String(n).padStart(12, '0');
  const merchantId = `10000000-0000-4000-8000-${id}`;
  const batchId = `30000000-0000-4000-8000-${id}`;
  return { merchantId, batchId };
}

type Scope = ReturnType<typeof scope>;

export function list(scope: Scope, saved: Partial<typeof batch> = {}) {
  return {
    batches: [{ ...batch, id: scope.batchId, ...saved }],
    nextCursor: null,
  };
}

export function detail(
  scope: Scope,
  section: 'items' | 'feeds',
  saved: Partial<typeof batch> = {}
) {
  const data = section === 'items' ? items : feeds;
  return { ...data, batch: { ...data.batch, id: scope.batchId, ...saved } };
}

export function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

export async function confirm(mode: string) {
  click(mode);
  await act(async () => click(`Confirm ${mode.toLowerCase()}`));
}

export function useMockR2History() {
  const fetcher = vi.fn<typeof fetch>();
  const queuedReads = new Map<string, Promise<Response>>();
  function readKey(merchantId: string, pathname: string, section: string) {
    return `${merchantId}:${pathname}:${section}`;
  }
  beforeEach(() => {
    fetcher.mockReset();
    queuedReads.clear();
    fetcher.mockImplementation((input, init) => {
      const url = new URL(String(input), 'http://localhost');
      const key = readKey(
        url.searchParams.get('merchantId') ?? '',
        url.pathname,
        url.searchParams.get('section') ?? ''
      );
      const response = init?.method === 'GET' ? queuedReads.get(key) : null;
      if (!response)
        return Promise.reject(new Error('Unexpected history request'));
      queuedReads.delete(key);
      return response;
    });
    vi.stubGlobal('fetch', fetcher);
    // biome-ignore lint/suspicious/noDocumentCookie: Synthetic CSRF cookie for real fetchWithCsrf.
    document.cookie = 'csrf-token=synthetic-token; path=/';
  });
  afterEach(() => {
    // biome-ignore lint/suspicious/noDocumentCookie: Clear synthetic cookie between tests.
    document.cookie = 'csrf-token=; Max-Age=0; path=/';
    vi.unstubAllGlobals();
  });

  function queue() {
    const pending = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(pending.promise);
    return (body: unknown, status = 200) =>
      act(async () => pending.resolve(Response.json(body, { status })));
  }

  function queueRead(scope: Scope, section?: 'items' | 'feeds') {
    const key = readKey(
      scope.merchantId,
      section ? `${path}/${scope.batchId}` : path,
      section ?? ''
    );
    const pending = Promise.withResolvers<Response>();
    queuedReads.set(key, pending.promise);
    return (body: unknown, status = 200) =>
      act(async () => pending.resolve(Response.json(body, { status })));
  }

  function select(scope: Scope) {
    click(`Select batch ${scope.batchId}`);
  }

  async function ready(scope: Scope) {
    const respondList = queue();
    const respondItems = queue();
    const respondFeeds = queue();
    const view = render(<JumiaHistoryPanel merchantId={scope.merchantId} />);
    await respondList(list(scope));
    select(scope);
    await respondItems(detail(scope, 'items'));
    await respondFeeds(detail(scope, 'feeds'));
    expect(screen.getByRole('button', { name: whole })).toBeEnabled();
    return view;
  }

  return {
    fetcher,
    queue,
    queueRead,
    select,
    ready,
    getCalls: () =>
      fetcher.mock.calls.filter(([, init]) => init?.method === 'GET'),
    postCalls: () =>
      fetcher.mock.calls.filter(([, init]) => init?.method === 'POST'),
  };
}
