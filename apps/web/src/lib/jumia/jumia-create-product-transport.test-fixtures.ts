import { vi } from 'vitest';
import {
  type JumiaCreateCommitFrame,
  type JumiaCreateWork,
  makeJumiaCreateProductTransport,
} from './jumia-create-product-transport';

export const FEED_ID = '12345678-1111-4111-8111-123456789abc';
const AUTHORIZATION_ID = '12345678-2222-4222-8222-123456789abc';
export const PROOF_ID = '12345678-3333-4333-8333-123456789abc';
export const TOKEN = 'synthetic-do-not-echo';
export const record = {
  name: { value: 'Synthetic product' },
  description: { value: 'A synthetic listing' },
  parentSku: 'P-1',
  sellerSku: 'S-1',
  variation: 'Default',
  brand: { code: 12, name: 'Synthetic brand' },
  category: { code: 34, name: 'Synthetic category' },
  images: [{ url: 'https://synthetic.example/image.png', primary: true }],
  price: { currency: 'USD', value: 10 },
  businessClients: [
    { businessClientCode: 'NG-RETAIL', price: { currency: 'NGN', value: 100 } },
  ],
  stock: 1,
  attributes: [{ name: 'Colour', value: 'Blue' }],
};

function work(): JumiaCreateWork {
  return {
    scope: {
      merchantId: 'abcdef12-1111-4111-8111-123456789abc',
      integrationId: 'abcdef12-2222-4222-8222-123456789abc',
      environment: 'staging',
      shopId: 'abcdef12-3333-4333-8333-123456789abc',
      businessClientCode: 'NG-RETAIL',
      countryCode: 'NG',
      localCurrency: 'NGN',
      authorizationId: AUTHORIZATION_ID,
      grantRevision: '2',
    },
    batchId: 'abcdef12-4444-4444-8444-123456789abc',
    epochId: 'abcdef12-5555-4555-8555-123456789abc',
    feedGroupId: 'abcdef12-6666-4666-8666-123456789abc',
    attributeSetId: 'abcdef12-7777-4777-8777-123456789abc',
    categoryCode: 34,
    requestFingerprint: 'a'.repeat(64),
    sourceDigest: 'b'.repeat(64),
    expiresAt: Date.now() + 10_000,
    products: [structuredClone(record)],
  };
}

function ok() {
  return new Response(JSON.stringify({ feedId: FEED_ID }), {
    status: 201,
    headers: { 'content-type': 'application/json' },
  });
}

export function makeFixture() {
  const events: string[] = [];
  const input = work();
  const consumed = new Set<string>();
  const getCredential = vi.fn(() =>
    Promise.resolve({
      scope: input.scope,
      proofId: PROOF_ID,
      activeBusinessClientCodes: ['NG-RETAIL'],
      accessToken: TOKEN,
      expiresAt: input.expiresAt,
    })
  );
  // Models only a positive, one-time transaction acknowledgment; it does not
  // establish that the absent production adapter enforces this CAS.
  const commit = vi.fn((frame: JumiaCreateCommitFrame): Promise<unknown> => {
    events.push('commit');
    if (consumed.has(frame.feedGroupId)) return Promise.resolve(null);
    consumed.add(frame.feedGroupId);
    return Promise.resolve({
      status: 'committed',
      frame: structuredClone(frame),
    });
  });
  const send = () => {
    events.push('POST');
    return Promise.resolve(ok());
  };
  const start = (candidate = input, signal = new AbortController().signal) =>
    makeJumiaCreateProductTransport({ getCredential, commit })(
      candidate,
      signal
    );
  return { input, events, commit, getCredential, start, send };
}

export const WIRE_MUTATIONS: [string, Record<string, unknown>][] = [
  ['mutation field', { status: 'active' }],
  [
    'nested mutation field',
    { price: { ...record.price, salePrice: { value: 1 } } },
  ],
  [
    'cross-client',
    {
      businessClients: [
        { ...record.businessClients[0], businessClientCode: 'NG-EXPRESS' },
      ],
    },
  ],
  [
    'multiple clients',
    {
      businessClients: [...record.businessClients, ...record.businessClients],
    },
  ],
  [
    'wrong local currency',
    {
      businessClients: [
        {
          ...record.businessClients[0],
          price: { value: 100, currency: 'USD' },
        },
      ],
    },
  ],
  ['wrong category', { category: { ...record.category, code: 99 } }],
  ['serialization hook', { toJSON: () => record }],
  ['oversized UTF-8', { description: { value: 'é'.repeat(300_000) } }],
];
