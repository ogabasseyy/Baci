import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';

const MAX_CATALOG_IMAGE_BYTES = 1048576;
const IMAGE_FETCH_TIMEOUT_MS = 2000;
const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);

export type CatalogImageFetcher = (
  url: string,
  timeoutMs?: number
) => Promise<{ bytes: Uint8Array; mime: string } | null>;

function isPublicGlobalIpv4(address: string): boolean {
  const octets = address.split('.').map(Number);
  if (
    octets.length !== 4 ||
    !octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
  ) {
    return false;
  }
  const [a = -1, b = -1, c = -1, d = -1] = octets;
  if (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    // IANA 192.0.0.0/24 IETF Protocol Assignments is non-global except 192.0.0.9/32 (PCP Anycast) and 192.0.0.10/32 (TURN Anycast).
    (a === 192 && b === 0 && c === 0 && d !== 9 && d !== 10) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 31 && c === 196) ||
    (a === 192 && b === 52 && c === 193) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 175 && c === 48) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  ) {
    return false;
  }
  return true;
}

function parseIpv6Hextets(address: string): number[] | null {
  let canonical: string;
  try {
    canonical = new URL(`https://[${address}]/`).hostname.slice(1, -1);
  } catch {
    return null;
  }
  const halves = canonical.split('::');
  if (halves.length > 2) return null;
  const parsePart = (part: string) =>
    part ? part.split(':').map((seg) => Number.parseInt(seg, 16)) : [];
  const left = parsePart(halves[0] ?? '');
  const right = halves.length === 2 ? parsePart(halves[1] ?? '') : [];
  const zeros = halves.length === 2 ? 8 - left.length - right.length : 0;
  if (zeros < 0) return null;
  const hextets =
    halves.length === 2
      ? [...left, ...new Array<number>(zeros).fill(0), ...right]
      : left;
  return hextets.length === 8 &&
    hextets.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff)
    ? hextets
    : null;
}

export function isPublicGlobalIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPublicGlobalIpv4(address);
  if (family === 6) {
    const h = parseIpv6Hextets(address);
    if (!h) return false;
    const [h0 = 0, h1 = 0, h2 = 0, h3 = 0, h4 = 0, h5 = 0, h6 = 0, h7 = 0] = h;
    if (
      h0 === 0 &&
      h1 === 0 &&
      h2 === 0 &&
      h3 === 0 &&
      h4 === 0 &&
      h5 === 0xffff
    ) {
      return isPublicGlobalIpv4(
        `${(h6 >> 8) & 0xff}.${h6 & 0xff}.${(h7 >> 8) & 0xff}.${h7 & 0xff}`
      );
    }
    // Only admit IANA Global Unicast 2000::/3 excluding special-purpose sub-allocations.
    if ((h0 & 0xe000) !== 0x2000) return false;
    if (
      (h0 === 0x2001 && (h1 & 0xfe00) === 0) ||
      (h0 === 0x2001 && h1 === 0x0db8) ||
      h0 === 0x2002 ||
      (h0 === 0x2620 && h1 === 0x004f && h2 === 0x8000) ||
      (h0 === 0x3fff && (h1 & 0xf000) === 0)
    ) {
      return false;
    }
    return true;
  }
  return false;
}

export function isAllowedPublicCatalogImageUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    (parsed.port !== '' && parsed.port !== '443')
  ) {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    isIP(host) !== 0
  ) {
    return null;
  }
  return parsed;
}

export function createPublicPinnedLookup(
  resolveAll: (
    hostname: string,
    cb: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void
  ) => void = (h, cb) => dnsLookup(h, { all: true }, cb)
) {
  return (
    hostname: string,
    opts: unknown,
    cb: (
      err: NodeJS.ErrnoException | null,
      addressOrList: string | LookupAddress[],
      family?: number
    ) => void
  ): void => {
    const wantsAll = Boolean(
      opts && typeof opts === 'object' && 'all' in opts && opts.all
    );
    resolveAll(hostname, (err, addresses) => {
      if (err || !addresses || addresses.length === 0) {
        cb(err ?? new Error('DNS_FAILED'), wantsAll ? [] : '', 4);
        return;
      }
      const list = Array.isArray(addresses) ? addresses : [addresses];
      if (!list.every((entry) => isPublicGlobalIp(entry.address))) {
        cb(new Error('BLOCKED_PRIVATE_IP'), wantsAll ? [] : '', 4);
        return;
      }
      if (wantsAll) {
        cb(null, list);
        return;
      }
      const chosen = list[0];
      if (!chosen) {
        cb(new Error('DNS_EMPTY'), '', 4);
        return;
      }
      cb(null, chosen.address, chosen.family);
    });
  };
}

export function fetchSafePublicCatalogImage(
  rawUrl: string,
  timeoutMs = IMAGE_FETCH_TIMEOUT_MS,
  deps?: {
    requestFn?: typeof httpsRequest;
    lookupFn?: ReturnType<typeof createPublicPinnedLookup>;
  }
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const parsed = isAllowedPublicCatalogImageUrl(rawUrl);
  if (!parsed || timeoutMs <= 0) return Promise.resolve(null);
  const requestImpl = deps?.requestFn ?? httpsRequest;
  const lookupImpl = deps?.lookupFn ?? createPublicPinnedLookup();
  return new Promise((resolve) => {
    let settled = false;
    let activeRes: { destroy: () => void } | null = null;
    let req: ReturnType<typeof httpsRequest> | null = null;
    const finish = (val: { bytes: Uint8Array; mime: string } | null) => {
      if (!settled) {
        settled = true;
        clearTimeout(wallClockTimer);
        resolve(val);
      }
    };
    const abortTransfer = () => {
      activeRes?.destroy();
      req?.destroy();
      finish(null);
    };
    const wallClockTimer = setTimeout(abortTransfer, timeoutMs);
    req = requestImpl(
      {
        protocol: 'https:',
        hostname: parsed.hostname,
        port: 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,*/*' },
        timeout: timeoutMs,
        agent: false,
        lookup: lookupImpl,
      },
      (res) => {
        activeRes = res;
        res.on('error', () => finish(null));
        if (settled) {
          abortTransfer();
          return;
        }
        const mime = (res.headers['content-type'] ?? '')
          .split(';')[0]
          ?.trim()
          .toLowerCase();
        const rawLen = res.headers['content-length'];
        const declaredLen =
          typeof rawLen === 'string' && /^\d+$/.test(rawLen)
            ? Number(rawLen)
            : null;
        if (
          res.statusCode !== 200 ||
          !mime ||
          !ALLOWED_IMAGE_MIMES.has(mime) ||
          (declaredLen !== null && declaredLen > MAX_CATALOG_IMAGE_BYTES)
        ) {
          abortTransfer();
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_CATALOG_IMAGE_BYTES) {
            abortTransfer();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (res.complete === false) {
            abortTransfer();
            return;
          }
          finish({ bytes: Buffer.concat(chunks), mime });
        });
        res.on('aborted', abortTransfer);
        res.on('close', () => finish(null));
      }
    );
    req.on('timeout', abortTransfer);
    req.on('error', () => finish(null));
    req.end();
  });
}
