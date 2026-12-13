export const IMMUTABLE_NEXT_STATIC_ASSET_HEADERS = {
  source: '/_next/static/:path*',
  headers: [
    {
      key: 'Cache-Control',
      value: 'public, max-age=31536000, immutable',
    },
    {
      key: 'X-Robots-Tag',
      value: 'noindex',
    },
  ],
};
