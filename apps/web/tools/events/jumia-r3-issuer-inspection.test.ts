import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { jumiaR3AuthorityFindings } from './jumia-r3-authority';
import { analyzeRpcSource } from './verify-event-pipeline-boundaries';

const proof = 'apps/web/src/lib/jumia/jumia-preflight-proof-rpc.ts';
const job = 'apps/web/src/lib/jumia/run-jumia-preflight-proof-job.ts';
const start = "import 'server-only';";
const issuerImport =
  "import { createJumiaPreflightProofRpcPorts } from './jumia-preflight-proof-rpc';";
const jobExport = 'export function runJumiaPreflightProofJob() {}';
const issuer = readFileSync(
  new URL('../../src/lib/jumia/jumia-preflight-proof-rpc.ts', import.meta.url),
  'utf8'
);
const findings = (source = issuer, additional: [string, string][] = []) =>
  jumiaR3AuthorityFindings(new Map([[proof, source], ...additional]));

it('accepts the exact proof issuer and unregistered composition without ordinary production RPC authority', () => {
  expect(
    findings(issuer, [[job, [start, issuerImport, jobExport].join('\n')]])
  ).toEqual([]);
  expect(analyzeRpcSource(proof, issuer, false)).toEqual([]);
  expect(analyzeRpcSource(proof, issuer, true)).toEqual(
    expect.arrayContaining([
      `${proof}: unclassified RPC read_jumia_preflight_proof_candidate`,
      `${proof}: unclassified RPC begin_jumia_preflight_shops_observation`,
      `${proof}: unclassified RPC record_jumia_preflight_shops_observation`,
      `${proof}: unclassified RPC stamp_jumia_preflight_proof`,
    ])
  );
});

it('does not send a proof RPC to a different allowlisted wire target', () => {
  const source = issuer.replace(
    "'rest/v1/rpc/read_jumia_preflight_proof_candidate' },",
    "'rest/v1/rpc/stamp_jumia_preflight_proof' },"
  );
  expect(source).not.toEqual(issuer);
  expect(findings(source)).toContain(
    `${proof}: Jumia R3 read_jumia_preflight_proof_candidate must use the scoped jumia_preflight_proof_writer issuer`
  );
});

it.each([
  [
    "aud: 'jumia-preflight-proof'",
    "aud: 'authenticated'",
    'read-anchored-candidate',
  ],
  ["'read-anchored-candidate'", "'read-candidate'", 'read-anchored-candidate'],
  ["'begin-accepted-proof'", "'begin-enrollment'", 'begin-accepted-proof'],
  ["'observe-enrollment'", "'observe-accepted-proof'", 'observe-enrollment'],
  ["'stamp-receipt'", "'observe-accepted-proof'", 'stamp-receipt'],
  [
    'jumia_proof_batch: batchId,',
    'jumia_proof_target: batchId,',
    'stamp-receipt',
  ],
])('rejects a proof issuer missing the exact %s contract (%#)', (input, output, purpose) => {
  const source = issuer.replace(input, output);
  expect(source).not.toEqual(issuer);
  expect(findings(source)).toEqual(
    expect.arrayContaining([
      expect.stringContaining(`missing proof purpose ${purpose} on`),
    ])
  );
});

it.each([
  [
    `${start}\n${issuerImport}\n${jobExport}\nexport { createJumiaPreflightProofRpcPorts };`,
    'unreviewed export',
  ],
  [
    `'use client';\n${start}\n${issuerImport}\n${jobExport}`,
    'unexpected runtime entrypoint',
  ],
  [
    `${start}\n${issuerImport}\n${jobExport}\nimport '../supabase/scoped-jwt.js';`,
    'unauthorized issuer dependency ../supabase/scoped-jwt.js',
  ],
  [
    `${start}\n${jobExport}\nimport('./jumia-preflight-proof-rpc');`,
    'expected exact static proof issuer import',
  ],
] as const)('rejects an unreviewed composition (%#)', (source, reason) => {
  expect(findings(issuer, [[job, source]])).toContain(
    `${job}: Jumia R3 ${reason}`
  );
});

it('catches extra generic or namespace access to the canonical proof issuer dependencies', () => {
  expect(findings(`${issuer}\nconst leak = signScopedSupabaseJwt;`)).toContain(
    `${proof}: Jumia R3 unused or generic proof issuer capability`
  );
  expect(
    findings(`${issuer}\nimport * as raw from '@/lib/supabase/scoped';`)
  ).toContain(
    `${proof}: Jumia R3 unexpected proof issuer dependency @/lib/supabase/scoped`
  );
});

it.each([
  'sendElsewhere(token);',
  'const escaped = { token };',
  'sendElsewhere(client);',
  "void client.from('other');",
  'client.rpc = otherRpc;',
  "void client.rpc('read_jumia_preflight_proof_candidate', { p_environment: env });",
  'sendElsewhere(guardedFetch);',
] as const)('rejects an extra use of proof authority (%#)', (use) => {
  const mutant = issuer.replace(
    "return client.rpc('read_jumia_preflight_proof_candidate'",
    `${use}\nreturn client.rpc('read_jumia_preflight_proof_candidate'`
  );
  expect(mutant).not.toBe(issuer);
  expect(findings(mutant)).not.toEqual([]);
});

it.each([
  [
    'createScopedClient(token, guardedFetch)',
    'createScopedClient(token, globalThis.fetch)',
  ],
  [
    '({ iat, exp, current, guardedFetch }) => {',
    '({ iat, exp, current }) => { const guardedFetch = globalThis.fetch;',
  ],
  [
    'build({ iat, exp, current, guardedFetch })',
    'build({ iat, exp, current, guardedFetch: globalThis.fetch })',
  ],
  [
    '({ iat, exp, current, guardedFetch }) =>',
    '({ iat, exp, current, guardedFetch = globalThis.fetch }) =>',
  ],
  [
    'const data = await dispatch(',
    'const dispatch = bypass; const data = await dispatch(',
  ],
] as const)('rejects a fetch without the exact dispatch-owned origin (%#)', (pattern, replacement) => {
  const mutant = issuer.replace(pattern, replacement);
  expect(mutant).not.toBe(issuer);
  expect(findings(mutant)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('missing proof purpose read-anchored-candidate'),
    ])
  );
});

it('rejects forwarding a fetch closed over outside the dispatch function', () => {
  const mutant = issuer
    .replace(
      'const guardedFetch: typeof globalThis.fetch',
      'const unusedFetch: typeof globalThis.fetch'
    )
    .replace(
      'async function dispatch(',
      'const guardedFetch = () => globalThis.fetch();\nasync function dispatch('
    );
  expect(mutant).not.toBe(issuer);
  expect(findings(mutant)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('missing proof purpose read-anchored-candidate'),
    ])
  );
});

it('rejects a raw package-alias import of the issuer and an emitted extension in the job', () => {
  const browser = 'apps/web/src/components/proof-preview.tsx';
  expect(
    findings(issuer, [
      [
        browser,
        "'use client'; import '@baci/web/src/lib/jumia/jumia-preflight-proof-rpc';",
      ],
      [
        job,
        [start, issuerImport.replace("rpc'", "rpc.js'"), jobExport].join('\n'),
      ],
    ])
  ).toEqual(
    expect.arrayContaining([
      `${browser}: Jumia R3 unauthorized import of ${proof}`,
      `${job}: Jumia R3 unauthorized import of ${proof}`,
    ])
  );
});

it.each([
  [
    'a fabricated wire acknowledgement',
    /const guardedFetch: typeof globalThis\.fetch = async \(input, init\) => \{[\s\S]*?\n {4}\};/,
    "const guardedFetch: typeof globalThis.fetch = async () => new Response('null');",
  ],
  [
    'extra use of the SDK request',
    /if \(!request\) return undefined;/,
    'if (!request) return undefined;\n    void Promise.resolve(request);',
  ],
] as const)('rejects %s inside the reviewed proof dispatch', (_reason, pattern, replacement) => {
  const mutant = issuer.replace(pattern, replacement);
  expect(mutant).not.toBe(issuer);
  expect(findings(mutant)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('missing proof purpose read-anchored-candidate'),
    ])
  );
});
