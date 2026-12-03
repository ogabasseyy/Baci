import { Buffer } from 'node:buffer';
import { createCipheriv, createHash } from 'node:crypto';
import { vi } from 'vitest';
import { jumiaAuthorizationCrypto } from './authorization-crypto';

import { createJumiaPreflightCredentialPreparation } from './jumia-preflight-credential-preparation';

type Factory = typeof createJumiaPreflightCredentialPreparation;

const merchantId = '11111111-1111-4111-8111-111111111111';
const integrationId = '22222222-2222-4222-8222-222222222222';
const authorizationId = '33333333-3333-4333-8333-333333333333';
const id = '44444444-4444-4444-8444-444444444444';
const other = '55555555-5555-4555-8555-555555555555';
const wall = Date.UTC(2030, 0, 1);
const origin = 'https://vendor-api-staging.jumia.com';
const secrets = {
  accessToken: 'synthetic.access-token',
  refreshToken: 'synthetic.refresh-token',
  clientId: 'synthetic.client-id',
};
const key = Buffer.alloc(32, 42).toString('base64');
const clientKeyHash = createHash('sha256')
  .update(secrets.clientId)
  .digest('hex');
const scope = {
  merchantId,
  integrationId,
  authorizationId,
  environment: 'staging',
  origin,
  shopId: 'Shop-42',
  businessClientCode: 'NG-Jumia',
  countryCode: 'NG',
} as const;
const ticket = {
  kind: 'accepted-proof',
  observationId: id,
  grantRevision: '9007199254740993',
  scope: {
    ...scope,
    batchId: id,
    epochId: other,
    requestFingerprint: 'b'.repeat(64),
    sourceDigest: 'c'.repeat(64),
  },
  openedAt: '2030-01-01T00:00:00+00:00',
  expiresAt: '2030-01-01T00:00:30+00:00',
} as const;
const claim = {
  merchantId,
  integrationId,
  authorizationId,
  environment: 'staging',
  businessClientCode: scope.businessClientCode,
  batchId: id,
  itemId: other,
  claimToken: other,
  generation: 2,
  deadline: '2030-01-01T00:00:20.000001+00:00',
  checkpoint: {
    scope: { bindingId: id, shopId: scope.shopId, sellerSku: 'SKU/ +42' },
    pageCap: 32 as const,
    successfulPages: 1,
    expectedCursor: 'cursor+/',
    tokenHistory: ['cursor+/'],
  },
} as const;
const metadata = {
  epochId: other,
  grantRevision: '9007199254740993',
  tokenExpiresAt: '2030-01-01T00:00:10.000001+00:00',
};
const request = {
  merchantId,
  integrationId,
  authorizationId,
  environment: 'staging',
  businessClientCode: scope.businessClientCode,
  shopId: scope.shopId,
  sellerSku: 'SKU/ +42',
  cursor: 'cursor+/',
} as const;
const validShops = {
  shops: [
    {
      id: scope.shopId,
      name: 'Shop',
      email: 'test@example.test',
      businessClients: [
        {
          code: scope.businessClientCode,
          name: 'Jumia NG',
          countryCode: 'NG',
          status: 'active',
          shortCode: 'JM',
        },
      ],
    },
  ],
};
const lastPage = { products: [], isLastPage: true, nextToken: null };

function legacyEnvelope() {
  const iv = Buffer.alloc(12, 23);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), iv);
  const data = Buffer.concat([
    cipher.update(JSON.stringify(secrets)),
    cipher.final(),
  ]);
  return Buffer.from(
    JSON.stringify({
      v: 1,
      iv: iv.toString('base64url'),
      tag: cipher.getAuthTag().toString('base64url'),
      data: data.toString('base64url'),
    })
  ).toString('base64url');
}

function projection(
  boundMerchant = merchantId,
  boundHash = clientKeyHash,
  accessToken = secrets.accessToken
) {
  return {
    merchantId,
    clientKeyHash,
    tokenExpiresAt: metadata.tokenExpiresAt,
    scopeExpiresAt: ticket.expiresAt,
    credentialCiphertext: jumiaAuthorizationCrypto.encrypt(
      { ...secrets, accessToken },
      key,
      `${boundMerchant}:${boundHash}`
    ),
  };
}

function setup(
  row: unknown = projection(),
  pageRow: unknown = row && typeof row === 'object'
    ? { ...row, scopeExpiresAt: claim.deadline }
    : row
) {
  const readObservation = vi.fn<Parameters<Factory>[0]['readObservation']>(
    async () => row
  );
  const readClaim = vi.fn<Parameters<Factory>[0]['readClaim']>(
    async () => pageRow
  );
  const send = vi.fn<Parameters<Factory>[0]['send']>((url) => {
    const response = Response.json(
      url.endsWith('/shops') ? validShops : lastPage
    );
    return Promise.resolve(
      Object.defineProperty(response, 'url', { value: url })
    );
  });
  const controller = new AbortController();
  const budget = {
    deadline: 50_000,
    signal: controller.signal,
    isCurrent: vi.fn(() => true),
  };
  const admit = vi.fn(() => true);
  const getEncryptionKey = vi.fn(() => key);
  const preparer = createJumiaPreflightCredentialPreparation({
    readObservation,
    readClaim,
    getEncryptionKey,
    send,
  });
  return {
    ...preparer,
    readObservation,
    readClaim,
    getEncryptionKey,
    send,
    budget,
    admit,
    controller,
  };
}

export {
  claim,
  id,
  lastPage,
  legacyEnvelope,
  merchantId,
  metadata,
  origin,
  other,
  projection,
  request,
  secrets,
  setup,
  ticket,
  wall,
};
