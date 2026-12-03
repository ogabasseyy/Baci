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
