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

export function isPublicGlobalIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const [a = -1, b = -1, c = -1] = address.split('.').map(Number);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    ) {
      return false;
    }
    return true;
  }
  if (family === 6) {
    const norm = address.toLowerCase();
    if (
      norm === '::' ||
      norm === '::1' ||
      norm.startsWith('fc') ||
      norm.startsWith('fd') ||
      /^fe[89ab]/.test(norm) ||
      norm.startsWith('ff') ||
      norm.startsWith('2001:db8:') ||
      norm.startsWith('100::')
    ) {
      return false;
    }
    if (norm.startsWith('::ffff:')) {
      const tail = norm.slice(7);
      return isIP(tail) === 4 ? isPublicGlobalIp(tail) : false;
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
