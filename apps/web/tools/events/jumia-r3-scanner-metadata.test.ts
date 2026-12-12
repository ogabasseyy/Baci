import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { jumiaR3AuthorityFindings } from './jumia-r3-authority';

const tools = 'apps/web/tools/events/';
const cases = [
  {
    filename: 'jumia-r3-quota-authority.ts',
    rpc: 'reserve_jumia_request_slot',
    call: 'client.rpc(quotaRpc);',
  },
  {
    filename: 'jumia-r3-claim-scope-authority.ts',
    rpc: 'read_jumia_preflight_proof_candidate',
    call: 'client.rpc([...proofRpcPolicies.keys()][0]);',
  },
];

it('only credits binder edge policy data at its reviewed path and bytes', () => {
  const filename = 'jumia-r3-web-binder-edges.ts';
  const path = tools + filename;
  const source = readFileSync(new URL(filename, import.meta.url), 'utf8');
  expect(jumiaR3AuthorityFindings(new Map([[path, source]]))).toEqual([]);
  expect(
    jumiaR3AuthorityFindings(
      new Map([[path, `${source}\nvoid import(specifier);`]])
    )
  ).toContain(`${path}: Jumia R3 unauthorized retained Web binder import`);
});

it.each(
  cases
)('accepts the reviewed $filename manifest at its own path only', ({
  filename,
  rpc,
}) => {
  const source = readFileSync(new URL(filename, import.meta.url), 'utf8');
  const own = tools + filename;
  expect(jumiaR3AuthorityFindings(new Map([[own, source]]))).toEqual([]);
  for (const sibling of [`${tools}sibling.ts`, 'apps/web/src/lib/sibling.ts']) {
    expect(jumiaR3AuthorityFindings(new Map([[sibling, source]]))).toContain(
      `${sibling}: Jumia R3 unauthorized RPC ${rpc}`
    );
  }
});

it.each(
  cases
)('does not let $filename use its own metadata for a runtime call', ({
  filename,
  rpc,
  call,
}) => {
  const source = readFileSync(new URL(filename, import.meta.url), 'utf8');
  const own = tools + filename;
  expect(
    jumiaR3AuthorityFindings(new Map([[own, `${source}\n${call}`]]))
  ).toContain(`${own}: Jumia R3 unauthorized RPC ${rpc}`);
});
