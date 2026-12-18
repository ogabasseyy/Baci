import { beforeEach, describe, expect, it, vi } from 'vitest';
import { storefrontAgentUiContract } from '@/schemas/storefront-agent-ui-contract';

const mock = vi.hoisted(() => ({
  shopping: vi.fn(),
  snapshot: vi.fn(),
  project: vi.fn(),
  search: vi.fn(),
}));

import {
  decision,
  messages,
  phoneRead,
  tenant,
} from './ogabassey-phone-response.test-support';

vi.mock('@/ai/chat-catalog-handlers', () => ({
  handleSearchProducts: mock.search,
}));
vi.mock('./ogabassey-phone-shopping', () => ({
  answerPhoneShopping: mock.shopping,
}));

vi.mock('@/lib/storefront-pdp-core-snapshot', () => ({
  readStorefrontPdpCoreSnapshot: mock.snapshot,
}));
vi.mock('@/lib/chatwoot/product-card-projection', () => ({
  projectChatwootProductCard: mock.project,
}));
vi.mock('@/lib/supabase/public', () => ({ createPublicClient: vi.fn() }));

import { tryOgabasseyPhoneResponse } from './ogabassey-phone-response';

const url = 'https://ogabassey.com/api/chat';
const text = 'The iPhone 11 is in stock.';

describe('Ogabassey phone response', () => {
  beforeEach(() => {
    mock.shopping
      .mockReset()
      .mockResolvedValue({ text, events: [], catalogChecked: true });
  });

  it.each([
    true,
    false,
  ])('negotiates shopping content (rich=%s) with the verified tenant', async (rich) => {
    const request = new Request(url, {
      headers: {
        Accept: rich ? storefrontAgentUiContract.mediaType : 'text/plain',
      },
    });
    const result = await tryOgabasseyPhoneResponse(
      request,
      messages,
      tenant,
      1000
    );
    expect(result?.headers.get('x-baci-santa-merchant-slug')).toBe('ogabassey');
    expect(result?.headers.get('x-baci-chat-catalog')).toBe('checked');
    if (rich)
      expect(await result?.json()).toEqual({ text, events: [], version: 1 });
    else expect(await result?.text()).toContain(text);
  });

  it('attaches research sources without changing the existing reply schema', async () => {
    const source = 'https://support.apple.com/111831';
    const text = `Source: ${source}`;
    const request = new Request(url, {
      headers: { Accept: storefrontAgentUiContract.mediaType },
    });
    mock.shopping.mockResolvedValueOnce({ text, events: [] });
    const plainCitation = await tryOgabasseyPhoneResponse(
      request,
      messages,
      tenant,
      1000
    );
    expect(plainCitation?.headers.has('x-baci-chat-verified-sources')).toBe(
      false
    );

    mock.shopping.mockResolvedValueOnce({
      text,
      events: [],
      verifiedSources: [source],
    });
    const research = await tryOgabasseyPhoneResponse(
      request,
      messages,
      tenant,
      1000
    );
    expect(research?.headers.get('x-baci-chat-verified-sources')).toBe(
      JSON.stringify([source])
    );
    expect(await research?.json()).toEqual({ text, events: [], version: 1 });
  });

  it('returns a scoped, honest fallback when shopping does not finish before the deadline', async () => {
    vi.useFakeTimers();
    try {
      mock.shopping.mockImplementation(() => new Promise(() => {}));
      const response = tryOgabasseyPhoneResponse(
        new Request(url),
        messages,
        tenant,
        1000
      );
      await vi.advanceTimersByTimeAsync(1000);
      const result = await response;
      expect(result?.headers.get('x-baci-santa-merchant-slug')).toBe(
        'ogabassey'
      );
      expect(result?.headers.get('x-baci-chat-catalog')).toBe('unavailable');
      expect(result?.headers.get('x-baci-shopping-state')).toBeNull();
      const reply = await result?.text();
      expect(reply).toContain('couldn’t check phone prices and stock');
      expect(reply).toContain(
        'Please resend the phone model and any options you want'
      );
      expect(reply).not.toContain('try again');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['How much is it?', true],
    ['How much is the Samsung Galaxy S24?', false],
  ])('keeps retry state only for the current selection: %s', async (content, keepState) => {
    const state = encodeURIComponent(
      JSON.stringify({
        version: 1,
        targets: [
          {
            model: 'iphone 11',
            storage: [128],
            colors: [],
            conditions: ['used'],
          },
        ],
        budget: null,
        productIds: ['22222222-2222-4222-8222-222222222222'],
      })
    );
    vi.useFakeTimers();
    try {
      mock.shopping.mockImplementation(() => new Promise(() => {}));
      decision.mockResolvedValueOnce(
        phoneRead(keepState ? undefined : 'galaxy s24')
      );
      const response = tryOgabasseyPhoneResponse(
        new Request(url, { headers: { 'x-baci-shopping-state': state } }),
        [{ role: 'user', content }],
        tenant,
        1000
      );
      await vi.advanceTimersByTimeAsync(1000);
      const result = await response;
      expect(result?.headers.get('x-baci-chat-catalog')).toBe('unavailable');
      const stateHeader = result?.headers.get('x-baci-shopping-state');
      expect(
        stateHeader ? JSON.parse(decodeURIComponent(stateHeader)) : null
      ).toEqual(keepState ? JSON.parse(decodeURIComponent(state)) : null);
      expect(await result?.text()).toContain(
        keepState ? 'try again' : 'Please resend the phone model'
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns a tenant-scoped client-closed response on request abort', async () => {
    const abort = new AbortController();
    const request = new Request(url, { signal: abort.signal });
    abort.abort();
    const result = await tryOgabasseyPhoneResponse(
      request,
      messages,
      tenant,
      1000
    );
    expect(result?.status).toBe(499);
    expect(result?.headers.get('x-baci-santa-merchant-slug')).toBe('ogabassey');
  });

  it('preserves the condition-offer signal for the shopping responder', async () => {
    mock.snapshot.mockResolvedValue({
      status: 'found',
      value: { kind: 'product', product: {} },
    });
    mock.project.mockReturnValue({
      ok: false,
      code: 'unsupported_condition_offers',
    });
    mock.shopping.mockImplementation(
      async (input: { inspect: (slug: string) => Promise<unknown> }) => {
        expect(await input.inspect('iphone-11')).toBe(
          'unsupported_condition_offers'
        );
        return null;
      }
    );

    const result = await tryOgabasseyPhoneResponse(
      new Request(url),
      messages,
      tenant,
      1000
    );
    expect(result?.headers.get('x-baci-chat-catalog')).toBe('unavailable');
    expect(mock.snapshot).toHaveBeenCalledWith(undefined, {
      merchantId: tenant.merchantId,
      productSlug: 'iphone-11',
    });
  });

  it('binds searches and same-slug snapshots to each resolved merchant', async () => {
    const other = {
      ...tenant,
      merchantId: 'merchant-2',
      merchantSlug: 'other-store',
      currencyCode: 'USD',
    };
    const fixture = {
      'merchant-1': { id: 'local-phone', slug: 'iphone-11', price: 250000 },
      'merchant-2': { id: 'foreign-phone', slug: 'iphone-11', price: 500 },
    };
    mock.search.mockImplementation(async (_, scope: typeof tenant) => ({
      products: [fixture[scope.merchantId as keyof typeof fixture]],
    }));
    mock.snapshot.mockImplementation(
      async (_, { merchantId }: typeof tenant) => ({
        status: 'found',
        value: {
          kind: 'product',
          product: fixture[merchantId as keyof typeof fixture],
        },
      })
    );
    mock.project.mockImplementation(({ product }) => ({ ok: true, product }));

    for (const store of [tenant, other]) {
      const expected = fixture[store.merchantId as keyof typeof fixture];
      mock.shopping.mockImplementation(async ({ search, inspect }) => {
        expect(await search('iphone 11')).toEqual([expected]);
        expect(await inspect('iphone-11')).toEqual(expected);
        return { text, events: [] };
      });
      await expect(
        tryOgabasseyPhoneResponse(new Request(url), messages, store, 1000)
      ).resolves.toMatchObject({ status: 200 });
      expect(mock.search).toHaveBeenLastCalledWith(
        { query: 'iphone 11' },
        store,
        expect.any(AbortSignal),
        'ranked-option-price'
      );
      expect(mock.project).toHaveBeenLastCalledWith({
        merchantId: store.merchantId,
        currency: store.currencyCode,
        requestedSlug: 'iphone-11',
        product: expected,
      });
    }
  });

  it('defers to later responders when time is up or no named phone intent applies', async () => {
    expect(
      await tryOgabasseyPhoneResponse(new Request(url), messages, tenant, 0)
    ).toBeNull();
    expect(mock.shopping).not.toHaveBeenCalled();
    decision.mockResolvedValueOnce({ admitted: false, plan: null });
    expect(
      await tryOgabasseyPhoneResponse(new Request(url), messages, tenant, 1000)
    ).toBeNull();
  });
});
it('returns a valid checkpoint when a current selection times out', async () => {
  vi.useFakeTimers();
  try {
    mock.shopping.mockImplementation(() => new Promise(() => {}));
    const token = 'ek1.02020202-2222-4444-8888-123456789012';
    decision.mockImplementationOnce(() => new Promise(() => {}));
    const pending = tryOgabasseyPhoneResponse(
      new Request(url, { headers: { 'x-baci-shopping-state': token } }),
      [{ role: 'user', content: 'How much is it?' }],
      tenant,
      1000
    );
    await vi.advanceTimersByTimeAsync(1000);
    const reply = await pending;
    expect(reply?.headers.get('x-baci-shopping-state')).toBe(token);
    expect(await reply?.text()).toMatch(/try again/i);
  } finally {
    vi.useRealTimers();
  }
});
