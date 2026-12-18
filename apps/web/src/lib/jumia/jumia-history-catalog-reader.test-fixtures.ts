import { vi } from 'vitest';
import type {
  JumiaHistoryCatalogBinding,
  JumiaHistoryCatalogCredential,
  JumiaHistoryCatalogPorts,
  JumiaHistoryCatalogRead,
} from './jumia-history-catalog-reader';
import { expected } from './jumia-history-observation.test-fixtures';
import type { JumiaHistoryPageReadRequest } from './jumia-history-observation-read';

export function binding(): JumiaHistoryCatalogBinding {
  return {
    merchantId: 'a0000000-0000-4000-8000-000000000001',
    integrationId: 'a0000000-0000-4000-8000-000000000002',
    authorizationId: 'a0000000-0000-4000-8000-000000000003',
    grantRevision: '14',
    environment: 'production',
    scope: { ...expected, countryCode: 'NG' },
  };
}

export function request(cursor: string | null = null, maxDecodedBytes = 1_024) {
  const consumeDecodedBytes = vi.fn(() => true);
  const admitGet = vi.fn(
    (): ReturnType<JumiaHistoryPageReadRequest['admitGet']> => ({
      consumeDecodedBytes,
    })
  );
  const controller = new AbortController();
  return {
    controller,
    consumeDecodedBytes,
    input: {
      scope: { ...expected },
      query: { shopId: expected.shopId, sellerSku: expected.sellerSku, cursor },
      deadline: Date.now() + 5_000,
      signal: controller.signal,
      maxDecodedBytes,
      admitGet,
    },
  };
}

export function credential(
  query: JumiaHistoryCatalogRead['query'] = request().input.query,
  pinned = binding()
): JumiaHistoryCatalogCredential {
  return {
    claims: { binding: pinned, query: { ...query } },
    activeBusinessClientCodes: [expected.businessClientCode],
    accessToken: 'synthetic.fixture-token',
    expiresAt: Date.now() + 5_000,
  };
}

export const bytes = (value: string) => new TextEncoder().encode(value);

export function response(
  url: string,
  body: BodyInit | null = '{}',
  init?: ResponseInit,
  redirected = false
) {
  const reply = new Response(body, init);
  Object.defineProperties(reply, {
    url: { value: url },
    redirected: { value: redirected },
  });
  return reply;
}

export function ports(query?: JumiaHistoryCatalogRead['query']) {
  const readCredential = vi.fn<JumiaHistoryCatalogPorts['readCredential']>(
    async () => credential(query)
  );
  const consume = vi.fn(() => true);
  const reserveQuota = vi.fn<JumiaHistoryCatalogPorts['reserveQuota']>(
    async () => ({ consume })
  );
  type Transport = JumiaHistoryCatalogPorts['sendOnce'];
  type WireGet = NonNullable<ReturnType<Parameters<Transport>[0]['admitWire']>>;
  const send = vi.fn(async (url: string, _init: WireGet['init']) =>
    response(url)
  );
  const sendOnce: Transport = ({ admitWire }) => {
    const get = admitWire();
    return get
      ? send(get.url, get.init)
      : Promise.reject(new Error('wire denied'));
  };
  return { readCredential, consume, reserveQuota, sendOnce, send };
}
