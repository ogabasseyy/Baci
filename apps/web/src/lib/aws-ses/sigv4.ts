import crypto from 'node:crypto';

export interface SignAwsRequestInput {
  method: string;
  url: string;
  region: string;
  service: string;
  accessKeyId: string;
  secretAccessKey: string;
  body?: string;
  headers?: Record<string, string>;
  now?: Date;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function hmacSha256(key: crypto.BinaryLike, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString();
  const dateStamp = iso.slice(0, 10).replace(/-/g, '');
  const timeStamp = iso.slice(11, 19).replace(/:/g, '');
  return { amzDate: `${dateStamp}T${timeStamp}Z`, dateStamp };
}

function encodeCanonicalPath(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => encodeURIComponent(decodeURIComponent(segment)))
    .join('/');
}

function encodeCanonicalQuery(searchParams: URLSearchParams): string {
  return Array.from(searchParams.entries())
    .sort(([keyA, valA], [keyB, valB]) =>
      keyA === keyB ? valA.localeCompare(valB) : keyA.localeCompare(keyB)
    )
    .map(
      ([key, val]) => `${encodeURIComponent(key)}=${encodeURIComponent(val)}`
    )
    .join('&');
}

/**
 * Signs an outbound HTTP request with AWS Signature Version 4.
 */
export function signAwsRequest({
  method,
  url,
  region,
  service,
  accessKeyId,
  secretAccessKey,
  body = '',
  headers = {},
  now = new Date(),
}: SignAwsRequestInput): Record<string, string> {
  const parsed = new URL(url);
  const { amzDate, dateStamp } = formatAmzDate(now);
  const payloadHash = sha256Hex(body);
  const normalizedMethod = method.toUpperCase();

  const mergedHeaders: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    mergedHeaders[key.toLowerCase()] = value.trim();
  }
  mergedHeaders.host = parsed.host;
  mergedHeaders['x-amz-date'] = amzDate;
  mergedHeaders['x-amz-content-sha256'] = payloadHash;

  const sortedHeaderKeys = Object.keys(mergedHeaders).sort();
  const canonicalHeaders = sortedHeaderKeys
    .map((key) => `${key}:${mergedHeaders[key]}\n`)
    .join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const canonicalRequest = [
    normalizedMethod,
    encodeCanonicalPath(parsed.pathname || '/'),
    encodeCanonicalQuery(parsed.searchParams),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto
    .createHmac('sha256', kSigning)
    .update(stringToSign, 'utf8')
    .digest('hex');

  return {
    ...mergedHeaders,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}
