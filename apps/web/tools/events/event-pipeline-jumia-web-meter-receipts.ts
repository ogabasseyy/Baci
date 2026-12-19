const web = 'apps/web/src';
const api = `${web}/app/api/marketplace/jumia/`;
const lib = `${web}/lib/jumia/`;
const binder = `${lib}bind-retained-jumia-web-client.ts`;
const quota = `${lib}jumia-quota-client.ts`;
const fresh = `${lib}jumia-fresh-oauth-shops.ts`;
const connect = `${api}connect/route.ts`;
const post = `${api}connect/post.ts`;
const selfAuthorization = `${api}connect/retained-self-authorization.ts`;
const helpers = `${lib}helpers.ts`;
const consignment = `${api}consignment/route.ts`;
const consignmentStock = `${api}consignment/get-jumia-consignment-stock.ts`;

// Exact Web callers only; provider quotas are not authorization substitutes.
const routes = [
  [
    'actions/route.ts',
    'a1f40d067372d5e6352a20f79e64fc3affc20d8f44da8c6758b2dc4a11aafc02',
  ],
  [
    'attribute-sets/[attributeSetId]/route.ts',
    '75c2a009b0cd91416fae1f475d9b604031b4e65eb321e34896b115e05874107b',
  ],
  [
    'brands/route.ts',
    '18908cbd28fdf7173c7dcf805640252330f8142d178f7b5fcca7accd29b4716e',
  ],
  [
    'categories/route.ts',
    'e3a0810efffd8cf5c06a450b3bf6b1fff3a228a12840a8d018dfa45cbd897246',
  ],
  [
    'consignment/get-jumia-consignment-stock.ts',
    '6d3cc35d0049d6c3eb9c765cd462adab1436a83a0776b64207034d5cc7749f0c',
  ],
  [
    'consignment/route.ts',
    '17c8ae9306ad22c050a570574a9062e014163d9303dd89c6abf93c7534986616',
  ],
  [
    'orders/[id]/items/route.ts',
    '9a03c6d76a09b20d1a8040421e766099df6e803677d629176d2eac9eccae3fe7',
  ],
  [
    'orders/route.ts',
    'cdd880808d964dc745dc613cc2ace8ab508138c194db4bc4d844101b1516a7fd',
  ],
  [
    'products/feed-status/route.ts',
    '35df96c9cc91f2d2c00dcbdd76556b3b45fc9a4220b88ca38ac236352f5a4840',
  ],
  [
    'products/preflight/route.ts',
    '09732937f7dbe3aa654bfaf6bc69b94d4b24dcf9b22ba46de80d618a5111f36d',
  ],
] as const;

const signerPrefixes = [
  ...routes.map(([path]) => [`${api}${path}`, binder, quota]),
  [consignment, consignmentStock, binder, quota],
  [connect, post, selfAuthorization, fresh, quota],
];
const originPrefixes = [[connect, post, selfAuthorization, helpers]];
const pins = new Map<string, string>([
  ...routes.map(([path, digest]): [string, string] => [
    `${api}${path}`,
    digest,
  ]),
  [binder, '5708157f7c0cb12f8290a0d6e4f3527937990e84b89c6f885b49e1b77ba9d574'],
  [connect, 'dc8d02c9b9b8ec5c06da434a221228df14e8e680c1dc9744673c5e32af2a216a'],
  [post, '9123427709e792e64b2efbdcac0707587668f8a6a99094f776df262a1d78899f'],
  [
    selfAuthorization,
    '8cc8b9cc97704208492ebb0ed00cf47c489258a44109a819ceae37104662764c',
  ],
  [helpers, '48aca33dd5f54986c8d4eab81f40e9e9b6e6718fc948bcd1c791fdf98ffef52f'],
]);
export const eventPipelineJumiaWebMeterReceipts = {
  signerPrefixes,
  originPrefixes,
  pins,
  originTerminal: [helpers, ['getJumiaEnvironment:readJumiaEnvironment']],
} as const;
