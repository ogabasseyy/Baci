import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const source = (file) => readFileSync(join(root, file), 'utf8');

test('staged batch routes neither grant dispatch nor mount the old proof issuer', () => {
  const api = 'apps/web/src/app/api';
  const protectedEntry =
    /run-jumia-(?:protected-preflight|preflight-proof-job)|(?:read|stamp)_jumia_preflight_proof|jumia-preflight-proof-observation/;
  const entrypoints = [
    `${api}/cron`,
    `${api}/marketplace/jumia`,
    'vps-workers/bin',
  ];
  for (const dir of entrypoints) {
    for (const file of readdirSync(join(root, dir), { recursive: true })) {
      if (!/\.(ts|sh)$/.test(file) || /\.test[.-]/.test(file)) continue;
      assert.doesNotMatch(source(join(dir, file)), protectedEntry, file);
    }
  }
  const batchHandler = source(
    `${api}/marketplace/jumia/products/export-batches/verified-handler.ts`
  );
  assert.doesNotMatch(
    batchHandler,
    /JumiaClient|createServiceClient|sendFeed|fetch\(/
  );
  for (const config of ['vercel.json', 'apps/web/vercel.json']) {
    assert.doesNotMatch(
      JSON.stringify(JSON.parse(source(config)).crons ?? []),
      /jumia.*(?:preflight|publish|create|export)/
    );
  }
  const guide = source('docs/runbooks/jumia-publishing-retirement.md');
  assert.match(
    guide,
    /Proof issuance, claim acquisition, claim scope and credential checks, and create authority recheck the protected R7 binding/
  );
  assert.match(guide, /Before any worker activation or role\/schedule change/);
});
