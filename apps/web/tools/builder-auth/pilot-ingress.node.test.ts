import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { test } from 'node:test';
import { acceptBuilderPilotIngress } from './pilot-ingress.ts';

const host = 'builder-auth.usebaci.com';

function request(peer: string, requestHost: string, url = '/auth') {
  return {
    socket: { remoteAddress: peer },
    url,
    headers: {
      host: requestHost,
      forwarded: 'host=evil.example',
      'x-forwarded-host': 'evil.example',
      'x-forwarded-proto': 'http',
      'x-forwarded-for': '203.0.113.1',
    },
  } as unknown as IncomingMessage;
}

test('pilot ingress accepts loopback and replaces caller-supplied forwarding headers', () => {
  const req = request('127.0.0.1', host);
  assert.equal(acceptBuilderPilotIngress(req, host), true);
  assert.deepEqual(req.headers, {
    host,
    'x-forwarded-host': host,
    'x-forwarded-proto': 'https',
  });
});

test('pilot ingress refuses external peers, other hosts, and absolute targets', () => {
  for (const req of [
    request('203.0.113.1', host),
    request('127.0.0.1', 'auth.usebaci.com'),
    request('127.0.0.1', host, 'https://evil.example/auth'),
    request('127.0.0.1', host, '/\\evil.example/auth'),
  ]) {
    assert.equal(acceptBuilderPilotIngress(req, host), false);
  }
});
