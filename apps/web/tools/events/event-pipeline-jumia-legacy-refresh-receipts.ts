const web = 'apps/web/src';
const api = `${web}/app/api/marketplace/jumia`;
const lib = `${web}/lib/jumia`;
const browserChain = [
  `${api}/callback/route.ts`,
  `${api}/callback/handler.ts`,
  `${api}/callback/callback-flow.ts`,
  `${api}/callback/runtime.ts`,
  `${api}/callback/runtime-impl.ts`,
];
const persistence = `${lib}/jumia-client-token-persistence.ts`;
const rotation = `${lib}/jumia-client-token-rotation.ts`;
const lease = `${lib}/jumia-authorization-refresh-lease.ts`;
const grantLoader = `${lib}/load-jumia-authorization-grant.ts`;
const loaderClient = `${lib}/jumia-credential-loader-client.ts`;
const client = `${lib}/client.ts`;
const oauthPersistence = `${api}/callback/oauth-persistence.ts`;
const oauthDiscovery = `${api}/connect/exchange/discover-jumia-oauth-shops.ts`;
const metadata = `${lib}/metadata-request.ts`;

// All 21 directed paths existed at origin/main 03c3d67bee1d before Q1/Q2.
// Keep these separate from the new quota branches: the legacy loader, its
// owner/manage checks and its narrow role are unchanged.
const callerPrefixes = [
  ...browserChain.map((_, start) => [
    ...browserChain.slice(start),
    oauthPersistence,
  ]),
  [`${api}/connect/exchange/route.ts`, oauthDiscovery],
  [`${api}/destination-context/route.ts`, metadata],
];

const paths = callerPrefixes.flatMap((prefix) =>
  [[lease], [rotation, lease], [rotation]].map((branch) => [
    ...prefix,
    client,
    persistence,
    ...branch,
    grantLoader,
    loaderClient,
    `${web}/lib/supabase/scoped-jwt.ts`,
    `${web}/lib/agentic/jwt-signing-material.ts`,
    `${web}/env.ts`,
  ])
);

// Remaining path nodes (routes, browser relays, signer, env) are already
// pinned by the enclosing graph policy. No legacy root or terminal exemption.
const sourcePins = new Map<string, string>([
  [
    oauthPersistence,
    '3a6a70a6c7aa4013798fcdde6120d8e7f58f92cb33e4f5d3785742a8d4c28d50',
  ],
  [
    oauthDiscovery,
    'b1ed130ddc359454bf26c4aa5bd0dcc5b0268e357b71275b405d3fd0ee685e04',
  ],
  [
    metadata,
    '7a0d3edb249288c2f168ec4041d9f70cf1f58a3911b3a554e51eee68f0458a20',
  ],
  [client, 'c9f647e9cfae5f328e966c946b0ecf77a6b7d5f52b144ad52d6352b63aa7f24a'],
  [
    persistence,
    '07384d9363301a3716f1a449e927a447676c1a5a862ef2b4f259505fbeec5ae7',
  ],
  [
    rotation,
    '0b384ce37f44174a7c9c047fee8d3d4c132d7f3dc64d657a0da9064c0012f200',
  ],
  [lease, '707610a14a0111ed9843870b0fbd2afb6699cd89b3b2e790e880924fc9278c50'],
  [
    grantLoader,
    'ec594158fde8293b72803597bb75ab8795628e3347e91bbfbf56d91a2499cc7c',
  ],
  [
    loaderClient,
    '6fc3b73ec0c77c4497fc456f0d8ebb675564e8b594d44ca986d8909aca79fd45',
  ],
]);

export const eventPipelineJumiaLegacyRefreshReceipts = {
  paths,
  sourcePins,
} as const;
