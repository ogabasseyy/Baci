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
const clientConfig = `${lib}/jumia-client-config.ts`;
const consignment = `${api}/consignment/route.ts`;
const stockHelper = `${api}/consignment/get-jumia-consignment-stock.ts`;
const selfAuthorizationRequest = `${api}/connect/self-authorization-connect-request.ts`;
const selfAuthorizationValidation = `${api}/connect/validate-jumia-self-authorization-for-connect.ts`;
const resumedAuthorizationClaim = `${api}/connect/claim-jumia-resumed-authorization.ts`;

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

const loaderTail = [
  grantLoader,
  loaderClient,
  `${web}/lib/supabase/scoped-jwt.ts`,
  `${web}/lib/agentic/jwt-signing-material.ts`,
  `${web}/env.ts`,
];
const refreshPathsFor = (prefix: readonly string[]) =>
  [[lease], [rotation, lease], [rotation]].map((branch) => [
    ...prefix,
    client,
    persistence,
    ...branch,
    ...loaderTail,
  ]);

// A metered branch exposed these already-existing convergence paths. Each of
// the 50 exact chains below resolves at origin/main 03c3d67bee1d as well as in
// the reviewed Web worktree. These are not meter authority or loader roots for
// the binders, and no sibling or arbitrary caller inherits their receipts.
const meteredLegacyClientPrefixes = [
  ...[
    'actions/route.ts',
    'orders/[id]/items/route.ts',
    'orders/route.ts',
    'products/export/route.ts',
    'products/feed-status/route.ts',
    'products/import/route.ts',
    'products/preflight/route.ts',
    'products/stock/route.ts',
    'products/update/route.ts',
  ].map((route) => [`${api}/${route}`]),
  [`${api}/attribute-sets/[attributeSetId]/route.ts`, metadata],
  [`${api}/brands/route.ts`, metadata],
  [`${api}/categories/route.ts`, metadata],
  [consignment],
  [stockHelper],
  [consignment, stockHelper],
];
const legacyConnectClaimPrefix = [
  `${api}/connect/route.ts`,
  `${api}/connect/post.ts`,
  selfAuthorizationRequest,
  selfAuthorizationValidation,
  resumedAuthorizationClaim,
];
const meteredLegacyPaths = [
  ...meteredLegacyClientPrefixes.flatMap(refreshPathsFor),
  [consignment, stockHelper, client, clientConfig, ...loaderTail],
  [...legacyConnectClaimPrefix, ...loaderTail],
  [...legacyConnectClaimPrefix, lease, ...loaderTail],
  [...legacyConnectClaimPrefix.slice(1), ...loaderTail],
  [...legacyConnectClaimPrefix.slice(1), lease, ...loaderTail],
];
const paths = [
  ...callerPrefixes.flatMap(refreshPathsFor),
  ...meteredLegacyPaths,
];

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
  [client, '040802f4e33a67a5f99d5392497df1e1f42d341f55aba8292574e8f6c7e4ac7e'],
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
  [
    clientConfig,
    '55c1ab1028d86513915754dfd37e9ab4557dfbdbf9ffc01f5dd6f0185c44cb0a',
  ],
  [
    selfAuthorizationRequest,
    '8ae71a477f1664eab0fead278034d4f71787d7c26d479b32532d264eb4052573',
  ],
  [
    selfAuthorizationValidation,
    '962a7c648b0e20ab806c2a19718c7dffd5aff428434f0eb2f98bd8bb982a7297',
  ],
  [
    resumedAuthorizationClaim,
    '82baa01bf38d5aed023bd3299ed1a277aca2c8a64f2a96940e0bd02e6e5493c6',
  ],
]);

export const eventPipelineJumiaLegacyRefreshReceipts = {
  paths,
  sourcePins,
} as const;
