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
    '63cc59a1608c47f29584952de97c56efa8e3fe894e2bd17f8d1a1745225b3136',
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
    'products/export/route.ts',
    'ed0faf3e6112fe2a2159d593b0eb29e862407dc9fa16e186f0a83299b0b3f872',
  ],
  [
    'products/feed-status/route.ts',
    'a7c807dadf238292701fba2acf690fbe983fd9840c644e69105b297e003486c5',
  ],
  [
    'products/import/route.ts',
    '27aad61b28a4722451a76b5a265d741d3e2843a5f3cea5bcd2418cb7a45de310',
  ],
  [
    'products/preflight/route.ts',
    '09732937f7dbe3aa654bfaf6bc69b94d4b24dcf9b22ba46de80d618a5111f36d',
  ],
  [
    'products/stock/route.ts',
    'be243cfebf67a3081404c9076278cfd6c9e04616b32e6197837a17b8d8946b99',
  ],
  [
    'products/update/route.ts',
    'ac8d0e4d4aedbc5e3687fa4c1efeea27858d7da74e60199100adbb37b6d56156',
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
  [binder, '92eff5c7622cb1d8c85519630b27c6bba1b86f0ef2bcd4f55ff66fcf6c00c0a6'],
  [connect, 'b00241e4ed9f8ad1e6554ed68d606f951d6ed35ea0fee4ab056b0f1bcf0219e8'],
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
