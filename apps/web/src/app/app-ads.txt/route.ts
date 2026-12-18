import { normalizeAdTxtHost } from '@/lib/ad-txt-host';

// Host-aware `/app-ads.txt` for mobile app inventory authorization (IAB Tech Lab
// app-ads.txt v1.0.3). Passed straight through the proxy via
// PUBLIC_MACHINE_READABLE_PATHS so this handler receives the original Host header.

const GOOGLE_ADMOB_LINE =
  'google.com, pub-9332275663101466, DIRECT, f08c47fec0942fa0';

// Ogabassey mobile storefront (Android `com.ogabassey.store`, iOS `id6472735367`)
// authorized sellers across Google AdMob, Meta Audience Network, and Pangle
// (Account 5047615 + official Pangle reseller demand partners).
const OGABASSEY_APP_ADS_TXT_BODY = `${[
  'OwnerDomain=ogabassey.com',
  GOOGLE_ADMOB_LINE,
  'facebook.com, 1054270291888107, DIRECT, c3e20eee3f780d68',
  'facebook.com, 1174419901592284, DIRECT, c3e20eee3f780d68',
  'facebook.com, 2040738753978508, DIRECT, c3e20eee3f780d68',
  'pangleglobal.com, 5047615, DIRECT',
  'opera.com, pub13738037153024, RESELLER, 55a0c5fd61378de3',
  'taurusx.com, 80068, RESELLER',
  'inmobi.com, c4319f8d812c4c93af6af06d3a10bf33, RESELLER, 83e75a7ae333ca9d',
  'pubmatic.com, 168292, RESELLER, 5d62403b186f2ace',
  'pubmatic.com, 168303, RESELLER, 5d62403b186f2ace',
  'start.io, 158727715, RESELLER',
  'display.io, 236374, RESELLER',
  'bidmachine.io, 1561, RESELLER',
  'bidmachine.io, 1560, RESELLER',
  'bidmachine.io, 1539, RESELLER',
  'indexexchange.com, 216408, RESELLER, 50b1c356f2c5c8fc',
  'rubiconproject.com, 28925, RESELLER, 0bfd66d529a55807',
  'bidease.com, P29k1jy31F0H, RESELLER',
].join('\n')}\n`;

const PLATFORM_APP_ADS_TXT_BODY = `${GOOGLE_ADMOB_LINE}\n`;

const NO_SELLERS_BODY =
  '# No authorized digital sellers are configured for this storefront.\n';

const OGABASSEY_APP_ADS_HOSTS = new Set([
  'ogabassey.com',
  'www.ogabassey.com',
  'ogabassey.usebaci.com',
]);

function resolveAppAdsBody(hostHeader: string | null): string {
  const host = normalizeAdTxtHost(hostHeader);
  if (!host) {
    return NO_SELLERS_BODY;
  }
  if (OGABASSEY_APP_ADS_HOSTS.has(host)) {
    return OGABASSEY_APP_ADS_TXT_BODY;
  }
  if (host === 'usebaci.com' || host.endsWith('.usebaci.com')) {
    return PLATFORM_APP_ADS_TXT_BODY;
  }
  return NO_SELLERS_BODY;
}

export function GET(request: Request): Response {
  const body = resolveAppAdsBody(request.headers.get('host'));

  return new Response(body, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=3600, s-maxage=86400',
      vary: 'Host',
    },
  });
}
