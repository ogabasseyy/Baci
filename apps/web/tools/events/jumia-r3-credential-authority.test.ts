import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseEventPipelineTypeScriptSource } from '../../src/lib/events/event-pipeline-typescript-source';
import { eventPipelineGovernedPaths } from './event-pipeline-governed-paths';
import { jumiaR3AuthorityFindings } from './jumia-r3-authority';
import { jumiaR3CredentialAuthority } from './jumia-r3-credential-authority';

const root = 'apps/web/src/lib/jumia/';
const wrapper = `${root}run-jumia-protected-preflight.ts`;
const issuer = `${root}jumia-preflight-credential-rpc.ts`;
const preparer = `${root}jumia-preflight-credential-preparation.ts`;
const issuerModule = './jumia-preflight-credential-rpc';
const prepareModule = './jumia-preflight-credential-preparation';
const role = 'jumia_preflight_credential_reader';
const rpc = 'read_jumia_preflight_scheduler_credential';
const exactImport = `import { createJumiaPreflightCredentialRpc } from '${issuerModule}';`;
const repoRoot = eventPipelineGovernedPaths.repoRoot();

function frozenCredentialGraph() {
  return new Map(
    [
      issuer,
      wrapper,
      preparer,
      `${root}jumia-preflight-credential-preparation-fence.ts`,
      `${root}jumia-single-https-attempt.ts`,
      `${root}jumia-quota-client.ts`,
      `${root}jumia-preflight-utc-expiry.ts`,
      `${root}jumia-preflight-admission-budget.ts`,
      `${root}jumia-preflight-proof-observation.ts`,
      `${root}run-jumia-preflight-page.ts`,
      `${root}run-jumia-preflight-proof-job.ts`,
      `${root}run-jumia-preflight-tick.ts`,
      'apps/web/src/schemas/jumia/preflight-credential-reply.ts',
    ].map((path) => [path, readFileSync(join(repoRoot, path), 'utf8')])
  );
}

function rejects(
  path: string,
  source: string,
  module: string,
  target?: string
) {
  return jumiaR3CredentialAuthority.refusedImport(
    path,
    parseEventPipelineTypeScriptSource(path, source),
    module,
    target
  );
}

describe('Jumia credential read static scope', () => {
  it('permits only the exact named internal wiring', () => {
    expect(rejects(wrapper, exactImport, issuerModule, issuer)).toBe(false);
    expect(
      rejects(
        wrapper,
        `import { createJumiaPreflightCredentialPreparation } from '${prepareModule}';`,
        prepareModule,
        preparer
      )
    ).toBe(false);
  });

  it.each([
    ['a sibling issuer importer', `${root}sibling.ts`, exactImport],
    [
      'an aliased binding',
      wrapper,
      `import { createJumiaPreflightCredentialRpc as read } from '${issuerModule}';`,
    ],
    [
      'a re-export',
      wrapper,
      `export { createJumiaPreflightCredentialRpc } from '${issuerModule}';`,
    ],
    [
      'a duplicate hidden edge',
      wrapper,
      `${exactImport} void import('${issuerModule}');`,
    ],
    ['a client-marked wrapper', wrapper, `'use client'; ${exactImport}`],
  ])('refuses %s in the credential graph', (_label, path, source) => {
    expect(rejects(path, source, issuerModule, issuer)).toBe(true);
  });

  it('rejects direct consumers even when resolution cannot follow a canonical alias', () => {
    for (const name of [
      'jumia-preflight-credential-rpc',
      'jumia-preflight-credential-preparation',
      'run-jumia-protected-preflight',
    ]) {
      const path = 'apps/web/src/app/api/sibling/route.ts';
      const alias = `@/lib/jumia/${name}`;
      expect(rejects(path, `import('${alias}');`, alias)).toBe(true);
    }
  });

  it('does not expose the private raw sender to a route or a transport barrel', () => {
    const module = './jumia-single-https-attempt';
    const exact =
      "import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';";
    expect(rejects(issuer, exact, module)).toBe(false);
    expect(rejects(`${root}index.ts`, exact, module)).toBe(true);
    expect(
      rejects(
        'apps/web/src/app/api/sample/route.ts',
        "export { sendJumiaSingleHttpsAttempt } from '@/lib/jumia/jumia-single-https-attempt';",
        '@/lib/jumia/jumia-single-https-attempt'
      )
    ).toBe(true);
  });

  it.each([
    'jumia-create-product-transport',
    'jumia-create-read-once',
    'vps-order-send',
    'web-order-expo-acceptance',
    'web-order-expo-receipts',
    'web-operational-shops-transport',
    'web-stock-post-transport',
    'web-stock-read-transport',
    'web-stock-target-proof',
  ])('permits the reviewed raw sender wiring for %s and rejects drift', (name) => {
    const path = `${root}${name}.ts`;
    const module = './jumia-single-https-attempt';
    const current = readFileSync(join(repoRoot, path), 'utf8');
    const findings = (source: string) =>
      jumiaR3AuthorityFindings(new Map([[path, source]]));
    const unauthorizedEdge = `${path}: Jumia R3 unauthorized scheduler credential import ${module}`;
    const unreviewedSource = `${path}: Jumia R3 unreviewed scheduler credential source`;

    expect(findings(current)).not.toContain(unauthorizedEdge);
    expect(findings(current)).not.toContain(unreviewedSource);

    const sibling = `${root}sibling.ts`;
    expect(jumiaR3AuthorityFindings(new Map([[sibling, current]]))).toContain(
      `${sibling}: Jumia R3 unauthorized scheduler credential import ${module}`
    );

    const changedWire = current.replace(
      "redirect: 'error'",
      "redirect: 'follow'"
    );
    expect(changedWire).not.toBe(current);
    expect(findings(changedWire)).toContain(unreviewedSource);

    const changedImport = current.replace(
      '{ sendJumiaSingleHttpsAttempt }',
      '{ sendJumiaSingleHttpsAttempt as sendRaw }'
    );
    expect(changedImport).not.toBe(current);
    expect(findings(changedImport)).toContain(unauthorizedEdge);
  });

  it('refuses credential RPC and role literals outside the exact issuer', () => {
    for (const value of [
      role,
      rpc,
      `rpc/${rpc}`,
      `https://supabase.example.test/rest/v1/rpc/${rpc}`,
    ]) {
      expect(jumiaR3CredentialAuthority.refusedLiteral(wrapper, value)).toBe(
        true
      );
    }
    expect(jumiaR3CredentialAuthority.refusedLiteral(issuer, role)).toBe(false);
    expect(jumiaR3CredentialAuthority.refusedLiteral(issuer, rpc)).toBe(false);
    expect(
      jumiaR3CredentialAuthority.refusedLiteral(issuer, `rest/v1/rpc/${rpc}`)
    ).toBe(false);
    expect(
      jumiaR3CredentialAuthority.refusedLiteral(issuer, `/rpc/${rpc}`)
    ).toBe(true);
  });

  it('requires a single server-only credential entrypoint', () => {
    const exact = "'server-only';";
    const marker = "import 'server-only';";
    const entry = 'export function createJumiaPreflightCredentialRpc() {}';
    const check = (source: string) =>
      jumiaR3CredentialAuthority.refusedSource(
        issuer,
        parseEventPipelineTypeScriptSource(issuer, source)
      );
    expect(check(`${marker} ${entry}`)).toBe(false);
    expect(check(`${exact} ${entry}`)).toBe(true);
    expect(check(`'use client'; ${marker} ${entry}`)).toBe(true);
    expect(check(`${marker} ${entry} export const raw = 1;`)).toBe(true);
  });

  it('accepts the reviewed dormant source graph and detects a privileged drift', () => {
    const sources = frozenCredentialGraph();
    expect(jumiaR3AuthorityFindings(sources)).toEqual([]);
    sources.set(
      issuer,
      `${sources.get(issuer)}\n// unreviewed privileged edit\n`
    );
    expect(jumiaR3AuthorityFindings(sources)).toContain(
      `${issuer}: Jumia R3 unreviewed scheduler credential source`
    );
  });

  it('rejects a route that reaches the dormant coordinator by a fragmented import', () => {
    const sources = frozenCredentialGraph();
    const path = 'apps/web/src/app/api/sample/route.ts';
    sources.set(
      path,
      "export async function POST() { return import /* fragment */ ('@/lib/' + 'ju' + 'mia/run-jumia-protected-preflight'); }"
    );
    expect(jumiaR3AuthorityFindings(sources)).toContain(
      `${path}: Jumia R3 unauthorized scheduler credential import @/lib/jumia/run-jumia-protected-preflight`
    );
  });

  it('rejects a fallback added to the explicit OAuth environment lookup', () => {
    const path = `${root}explicit-jumia-environment.ts`;
    const source = readFileSync(join(repoRoot, path), 'utf8');
    const changed = source.replace(
      'process.env.JUMIA_ENVIRONMENT;',
      "process.env.JUMIA_ENVIRONMENT ?? 'staging';"
    );
    expect(changed).not.toBe(source);
    expect(jumiaR3AuthorityFindings(new Map([[path, source]]))).toEqual([]);
    expect(jumiaR3AuthorityFindings(new Map([[path, changed]]))).toContain(
      `${path}: Jumia R3 unreviewed scheduler credential source`
    );
  });

  it('pins the two fixed shop transports and rejects ignoring a refused permit', () => {
    const fresh = `${root}jumia-fresh-oauth-shops.ts`;
    const destination = `${root}jumia-retained-destination-shops.ts`;
    const current = readFileSync(join(repoRoot, fresh), 'utf8');
    const destinationSource = readFileSync(join(repoRoot, destination), 'utf8');
    const ignored = current.replace('!permit.consume()', 'false');
    expect(ignored).not.toBe(current);
    expect(jumiaR3CredentialAuthority.hasSourceDrift(fresh, current)).toBe(
      false
    );
    expect(
      jumiaR3CredentialAuthority.hasSourceDrift(destination, destinationSource)
    ).toBe(false);
    expect(jumiaR3CredentialAuthority.hasSourceDrift(fresh, ignored)).toBe(
      true
    );
  });
});
