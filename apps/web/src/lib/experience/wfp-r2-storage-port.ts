import { createHash, createHmac } from 'node:crypto';
import type { WfpR2StoragePort } from './wfp-broker-from-env';

export const DEFAULT_R2_STOREFRONT_BUCKET = 'baci-storefront-releases';

const ACCOUNT_ID_RE = /^[a-f0-9]{32}$/i;
const BUCKET_RE = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$/;
const EMPTY_SHA256 =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmacBytes(key: Uint8Array | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeRfc3986Segment(seg: string): string {
  return encodeURIComponent(seg).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function validateAndEncodeR2Key(key: string): string {
  if (
    !key ||
    key.startsWith('/') ||
    key.endsWith('/') ||
    key.includes('\\') ||
    hasControlChar(key)
  ) {
    throw new Error('WFP_R2_INVALID_OBJECT_KEY');
  }
  const segments = key.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new Error('WFP_R2_INVALID_OBJECT_KEY');
    }
  }
  return segments.map(encodeRfc3986Segment).join('/');
}

export interface CloudflareR2StorageConfig {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

export function createCloudflareR2StoragePort(
  config: CloudflareR2StorageConfig
): WfpR2StoragePort {
  const accountId = config.accountId.trim().toLowerCase();
  if (!ACCOUNT_ID_RE.test(accountId)) {
    throw new Error('WFP_INVALID_ACCOUNT_ID');
  }
  const accessKeyId = config.accessKeyId.trim();
  const secretAccessKey = config.secretAccessKey.trim();
  if (!accessKeyId || !secretAccessKey) {
    throw new Error('WFP_R2_CREDENTIALS_MISSING');
  }
  const bucketName = (
    config.bucketName?.trim() || DEFAULT_R2_STOREFRONT_BUCKET
  ).toLowerCase();
  if (!BUCKET_RE.test(bucketName)) {
    throw new Error('WFP_R2_INVALID_BUCKET_NAME');
  }
  const fetchFn = config.fetchImpl ?? fetch;
  const nowFn = config.now ?? (() => new Date());
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const contentTypeCache = new Map<string, string>();
  const etagCache = new Map<string, string>();
  const recordBounded = (
    map: Map<string, string>,
    key: string,
    raw: string | null
  ) => {
    const clean = raw?.trim() ?? '';
    if (!clean) return;
    map.delete(key);
    if (map.size >= 512) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    map.set(key, clean);
  };

  const signedRequest = (
    method: 'GET' | 'HEAD' | 'PUT' | 'DELETE',
    key: string,
    body?: Uint8Array,
    contentType?: string,
    conditionHeader?: readonly ['if-match' | 'if-none-match', string]
  ): Promise<Response> => {
    const encodedKey = validateAndEncodeR2Key(key);
    const canonicalUri = `/${encodeRfc3986Segment(bucketName)}/${encodedKey}`;
    const amzDate = nowFn()
      .toISOString()
      .replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = body ? sha256Hex(body) : EMPTY_SHA256;
    const cleanCt = contentType?.replace(/[\r\n]/g, '').trim();
    const cond = conditionHeader
      ? ([
          conditionHeader[0],
          conditionHeader[1].replace(/[\r\n]/g, '').trim(),
        ] as [string, string])
      : null;
    const rawEntries: [string, string][] = [
      ['host', host],
      ['x-amz-content-sha256', payloadHash],
      ['x-amz-date', amzDate],
    ];
    if (cleanCt) rawEntries.push(['content-type', cleanCt]);
    if (cond) rawEntries.push(cond);
    const headerEntries = rawEntries.sort(([a], [b]) => a.localeCompare(b));
    const canonicalHeaders = headerEntries
      .map(([k, v]) => `${k}:${v}\n`)
      .join('');
    const signedHeaders = headerEntries.map(([k]) => k).join(';');
    const canonicalRequest = [
      method,
      canonicalUri,
      '',
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');
    const scope = `${dateStamp}/auto/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      scope,
      sha256Hex(canonicalRequest),
    ].join('\n');
    const kDate = hmacBytes(`AWS4${secretAccessKey}`, dateStamp);
    const kRegion = hmacBytes(kDate, 'auto');
    const kService = hmacBytes(kRegion, 's3');
    const kSigning = hmacBytes(kService, 'aws4_request');
    const signature = createHmac('sha256', kSigning)
      .update(stringToSign, 'utf8')
      .digest('hex');
    const headers: Record<string, string> = {
      ...(cleanCt ? { 'content-type': cleanCt } : {}),
      ...(cond ? { [cond[0]]: cond[1] } : {}),
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
    return fetchFn(`https://${host}${canonicalUri}`, {
      method,
      headers,
      ...(body ? { body: body.slice().buffer as ArrayBuffer } : {}),
    });
  };

  return {
    async putR2Object(key, bytes, contentType) {
      const res = await signedRequest('PUT', key, bytes, contentType);
      await res.body?.cancel().catch(() => undefined);
      if (!res.ok) throw new Error(`WFP_R2_PUT_FAILED_${res.status}`);
      recordBounded(contentTypeCache, key, contentType);
      const putEtag = res.headers.get('etag');
      if (putEtag?.trim()) {
        recordBounded(etagCache, key, putEtag);
      } else {
        etagCache.delete(key);
      }
    },
    async putR2ObjectIfMatch(key, bytes, contentType, expectedEtag) {
      const cond: readonly ['if-match' | 'if-none-match', string] = expectedEtag
        ? ['if-match', expectedEtag]
        : ['if-none-match', '*'];
      const res = await signedRequest('PUT', key, bytes, contentType, cond);
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 412) return false;
      if (!res.ok) throw new Error(`WFP_R2_PUT_FAILED_${res.status}`);
      recordBounded(contentTypeCache, key, contentType);
      const casEtag = res.headers.get('etag');
      if (casEtag?.trim()) {
        recordBounded(etagCache, key, casEtag);
      } else {
        etagCache.delete(key);
      }
      return true;
    },
    async getR2Object(key) {
      const res = await signedRequest('GET', key);
      if (res.status === 404) {
        await res.body?.cancel().catch(() => undefined);
        etagCache.delete(key);
        return null;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`WFP_R2_GET_FAILED_${res.status}`);
      }
      recordBounded(contentTypeCache, key, res.headers.get('content-type'));
      recordBounded(etagCache, key, res.headers.get('etag'));
      return new Uint8Array(await res.arrayBuffer());
    },
    async getR2ObjectEtag(key) {
      const cached = etagCache.get(key);
      if (cached) return cached;
      const res = await signedRequest('HEAD', key);
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 404) {
        etagCache.delete(key);
        return null;
      }
      if (!res.ok) {
        throw new Error(`WFP_R2_HEAD_FAILED_${res.status}`);
      }
      const headEtag = res.headers.get('etag')?.trim() || null;
      recordBounded(contentTypeCache, key, res.headers.get('content-type'));
      recordBounded(etagCache, key, headEtag);
      return headEtag;
    },
    getR2ObjectContentType(key) {
      return contentTypeCache.get(key) ?? null;
    },
    async deleteR2Object(key) {
      const res = await signedRequest('DELETE', key);
      await res.body?.cancel().catch(() => undefined);
      if (!res.ok && res.status !== 404) {
        throw new Error(`WFP_R2_DELETE_FAILED_${res.status}`);
      }
      contentTypeCache.delete(key);
      etagCache.delete(key);
    },
  };
}

export function createCloudflareR2StoragePortFromEnv(options?: {
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}): WfpR2StoragePort {
  const env = options?.env ?? process.env;
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? '';
  if (!accountId) throw new Error('WFP_CLOUDFLARE_ACCOUNT_ID_MISSING');
  const accessKeyId =
    env.R2_ACCESS_KEY_ID?.trim() ||
    env.CLOUDFLARE_R2_ACCESS_KEY_ID?.trim() ||
    '';
  const secretAccessKey =
    env.R2_SECRET_ACCESS_KEY?.trim() ||
    env.CLOUDFLARE_R2_SECRET_ACCESS_KEY?.trim() ||
    '';
  return createCloudflareR2StoragePort({
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName: env.R2_STOREFRONT_BUCKET_NAME?.trim() || undefined,
    fetchImpl: options?.fetchImpl,
    now: options?.now,
  });
}
