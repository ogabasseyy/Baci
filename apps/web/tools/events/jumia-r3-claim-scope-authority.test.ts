import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { jumiaR3AuthorityFindings } from './jumia-r3-authority';
import { analyzeRpcSource } from './verify-event-pipeline-boundaries';

const scheduler = 'apps/web/src/lib/jumia/jumia-preflight-scheduler-client.ts';
const scopeRead = 'resolve_jumia_preflight_claim_scope';
const issuer = readFileSync(
  new URL(
    '../../src/lib/jumia/jumia-preflight-scheduler-client.ts',
    import.meta.url
  ),
  'utf8'
);
const findings = (source = issuer, additional: [string, string][] = []) =>
  jumiaR3AuthorityFindings(new Map([[scheduler, source], ...additional]));

it('accepts only the scoped worker issuer, outside general production RPC authority', () => {
  expect(findings()).toEqual([]);
  expect(analyzeRpcSource(scheduler, issuer, true)).toContain(
    `${scheduler}: unclassified RPC ${scopeRead}`
  );
});

it('rejects sibling RPC and REST calls and imports from a runtime route', () => {
  const route = 'apps/web/src/app/api/manual-jumia/route.ts';
  expect(
    findings(issuer, [
      [
        route,
        [
          "import '@/lib/jumia/jumia-preflight-scheduler-client';",
          `client.rpc('${scopeRead}', { p_claim: forged });`,
          `fetch('/rest/v1/rpc/${scopeRead}');`,
        ].join('\n'),
      ],
    ])
  ).toEqual(
    expect.arrayContaining([
      `${route}: Jumia R3 unauthorized RPC ${scopeRead}`,
      `${route}: Jumia R3 unauthorized import of ${scheduler}`,
    ])
  );
});

it('rejects a sibling REST path relative to its configured base', () => {
  const route = 'apps/web/src/app/api/manual-jumia/route.ts';
  expect(
    findings(issuer, [[route, `fetch(new URL('rpc/${scopeRead}', restBase));`]])
  ).toContain(`${route}: Jumia R3 unauthorized RPC ${scopeRead}`);
});

it.each([
  ["aud: 'authenticated'", "aud: 'jumia-preflight-proof'"],
  ["'resolve-claim-scope'", "'server-duplicate-preflight'"],
  ["role: 'jumia_preflight_worker'", "role: 'jumia_preflight_proof_writer'"],
  [
    'jumia_preflight_environment: claim.environment',
    "jumia_preflight_environment: 'production'",
  ],
  [
    'jumia_preflight_claim_token: claim.claimToken',
    'jumia_preflight_claim_token: caller.claimToken',
  ],
  ['p_claim: claim', 'p_claim: caller'],
  ['exp: iat + JWT_SECONDS', 'exp: iat + 16'],
  ['jti: randomUUID()', 'jti: claim.claimToken'],
])('rejects a claim-scope issuer with incorrect exact authority (%#)', (original, replacement) => {
  const mutant = issuer.replace(original, replacement);
  expect(mutant).not.toBe(issuer);
  expect(findings(mutant)).toContain(
    `${scheduler}: Jumia R3 ${scopeRead} must use the scoped jumia_preflight_worker issuer`
  );
});
