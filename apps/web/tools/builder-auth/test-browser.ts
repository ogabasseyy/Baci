import assert from 'node:assert/strict';
import { request as httpsRequest } from 'node:https';

type BrowserResponse = {
  status: number;
  location?: string;
  referrerPolicy?: string;
  contentSecurityPolicy?: string;
  text: string;
};

export function createTestBrowser(issuer: string, transportOrigin = issuer) {
  const jar = new Map<string, { value: string; path: string }>();
  function send(
    path: string,
    form?: Record<string, string>
  ): Promise<BrowserResponse> {
    const url = new URL(path, issuer);
    assert.equal(url.origin, issuer);
    return new Promise<BrowserResponse>((resolve, reject) => {
      const body = form ? new URLSearchParams(form).toString() : undefined;
      const req = httpsRequest(
        new URL(url.pathname + url.search, transportOrigin),
        {
          rejectUnauthorized: false,
          agent: false,
          method: form ? 'POST' : 'GET',
          headers: {
            host: url.host,
            cookie: [...jar]
              .filter(([, c]) => url.pathname.startsWith(c.path))
              .map(([name, c]) => `${name}=${c.value}`)
              .join('; '),
            ...(form
              ? {
                  ...(url.pathname.startsWith('/interaction/')
                    ? { origin: issuer }
                    : {}),
                  'content-type': 'application/x-www-form-urlencoded',
                  'content-length': String(Buffer.byteLength(body ?? '')),
                }
              : {}),
          },
        },
        (res) => {
          for (const cookie of res.headers['set-cookie'] ?? []) {
            const [pair, ...attrs] = cookie.split(';');
            assert(pair);
            const at = pair.indexOf('=');
            const name = pair.slice(0, at);
            const value = pair.slice(at + 1);
            const path =
              attrs
                .find((a) => a.trim().toLowerCase().startsWith('path='))
                ?.trim()
                .slice(5) ?? '/';
            if (!value) jar.delete(name);
            else jar.set(name, { value, path });
          }
          let text = '';
          res.on('data', (c) => {
            text += c;
          });
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 500,
              location: res.headers.location,
              contentSecurityPolicy:
                res.headers['content-security-policy']?.toString(),
              referrerPolicy: res.headers['referrer-policy']?.toString(),
              text,
            })
          );
        }
      );
      req.on('error', reject);
      req.setTimeout(5000, () => req.destroy(new Error('Fixture timeout')));
      req.end(body);
    });
  }

  return { jar, send };
}

export function requireString(value: string | null | undefined): string {
  assert(value);
  return value;
}
