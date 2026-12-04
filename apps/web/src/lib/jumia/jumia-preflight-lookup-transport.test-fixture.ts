import { vi } from 'vitest';
import type { createJumiaPreflightLookupTransport as createLookupTransport } from './jumia-preflight-lookup-transport';

export function createPreflightLookupTransportTestFixture(
  createJumiaPreflightLookupTransport: typeof createLookupTransport
) {
  const shopId = '74a7e78e-a415-4b3e-b321-ca8d7abca372';
  const sellerSku = 'Exact+É&SKU=A';
  const query = { shopId, sellerSku, cursor: null };
  const destination = {
    environment: 'staging' as const,
    shopId,
    businessClientCode: 'NG-JUMIA',
  };
  const credential = { ...destination, accessToken: 'synthetic.token-value' };
  const finalPage = { products: [], nextToken: null, isLastPage: true };
  const oneMiB = 1_048_576;
  const encoder = new TextEncoder();

  function budget(signal = new AbortController().signal) {
    return { deadline: performance.now() + 10_000, signal };
  }

  function createTestTransport(
    ...args: Parameters<typeof createJumiaPreflightLookupTransport>
  ) {
    const sendPage = createJumiaPreflightLookupTransport(...args);
    return (
      request: Parameters<typeof sendPage>[0],
      limit: Parameters<typeof sendPage>[1],
      admit = () => true
    ) => sendPage(request, limit, admit);
  }

  function setup() {
    const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
    send.mockImplementation(async () => Response.json(finalPage));
    const scope = { ...destination, ...query };
    return {
      send,
      scope,
      getPage: createTestTransport(scope, credential, send),
    };
  }

  return {
    shopId,
    sellerSku,
    query,
    credential,
    finalPage,
    oneMiB,
    encoder,
    budget,
    createTestTransport,
    setup,
  };
}

export type PreflightLookupTransportTestFixture = ReturnType<
  typeof createPreflightLookupTransportTestFixture
>;
