import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { test } from 'node:test';
import { writeConsentPage } from './write-consent-page.ts';

const basePolicy =
  "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
const state = {
  actorUserId: 'fixture-actor',
  ownedMerchantId: 'fixture-shop',
  requestedScopes: ['storefront.read'],
  csrf: 'fixture-csrf',
  resource: 'https://builder-mcp.usebaci.com/builder/mcp',
};

function write(callback: unknown) {
  const headers = new Map([['content-security-policy', basePolicy]]);
  let status: number | undefined;
  let body: string | undefined;
  const response = {
    setHeader: (name: string, value: string) => headers.set(name, value),
    writeHead: (code: number, values: Record<string, string>) => {
      status = code;
      for (const [name, value] of Object.entries(values))
        headers.set(name, value);
    },
    end: (value: string) => {
      body = value;
    },
  } as unknown as ServerResponse;
  writeConsentPage(response, state, '/interaction/fixture', callback);
  return { headers, status, body };
}

test('preserves POST Origin and permits form redirects only to the registered HTTPS origin', () => {
  const { headers, status, body } = write(
    'https://chatgpt.com/connector_platform_oauth_redirect'
  );
  assert.equal(status, 200);
  assert.equal(headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(headers.get('referrer-policy'), 'strict-origin');
  const css = body?.match(/<style>([\s\S]+?)<\/style>/)?.[1];
  assert.ok(css);
  assert.equal(
    headers.get('content-security-policy'),
    `default-src 'none'; style-src 'sha256-${createHash('sha256').update(css).digest('base64')}'; form-action 'self' https://chatgpt.com; frame-ancestors 'none'; base-uri 'none'`
  );
  assert.match(
    body ?? '',
    /<form method="post" action="\/interaction\/fixture">/
  );
});

test('keeps the restrictive default CSP when no HTTPS callback is available', () => {
  for (const callback of [undefined, 'http://localhost/callback']) {
    const { headers, status } = write(callback);
    assert.equal(status, 200);
    assert.equal(
      headers
        .get('content-security-policy')
        ?.replace(/ style-src 'sha256-[^']+';/, ''),
      basePolicy
    );
    assert.equal(headers.get('referrer-policy'), 'strict-origin');
  }
});
