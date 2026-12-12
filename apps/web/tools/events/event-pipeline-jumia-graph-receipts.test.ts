import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { serviceAuthorityGraphFindings } from './event-pipeline-service-authority-graph';

const app = 'apps/web/src';
const lib = `${app}/lib/jumia`;
const api = `${app}/app/api/marketplace/jumia`;
const callback = `${api}/callback`;
const browser = `${callback}/route.ts`;
const exchange = `${api}/connect/exchange/route.ts`;
const destination = `${api}/destination-context/route.ts`;
const metadata = `${lib}/metadata-request.ts`;
const fresh = `${lib}/jumia-fresh-oauth-shops.ts`;
const quota = `${lib}/jumia-quota-client.ts`;
const coordinator = `${lib}/run-jumia-protected-preflight.ts`;
const proofJob = `${lib}/run-jumia-preflight-proof-job.ts`;
const proofRpc = `${lib}/jumia-preflight-proof-rpc.ts`;
const tick = `${lib}/run-jumia-preflight-tick.ts`;
const worker = `${lib}/jumia-preflight-scheduler-client.ts`;
const reader = `${lib}/jumia-preflight-credential-rpc.ts`;
const signer = `${app}/lib/agentic/jwt-signing-material.ts`;
const scopedJwt = `${app}/lib/supabase/scoped-jwt.ts`;
const env = `${app}/env.ts`;
const cli = `${app}/scripts/sync-jumia-orders.ts`;
const orderSync = `${lib}/order-sync.ts`;
const expo = `${app}/lib/expo-push.ts`;
const admin = `${app}/lib/supabase/admin.ts`;
const signerTail = [scopedJwt, signer, env];

const readSource = (path: string) =>
  readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');

function graph(...paths: string[]): Map<string, string> {
  return new Map(paths.map((path) => [path, readSource(path)]));
}

function findings(
  files: Map<string, string>,
  root: string,
  inherited = new Map<string, string>()
): string[] {
  return serviceAuthorityGraphFindings(files, [root], inherited).filter(
    (finding) => finding.includes(`credential authority ${env}`)
  );
}

it.each([
  [
    browser,
    `${callback}/handler.ts`,
    `${callback}/callback-flow.ts`,
    `${callback}/runtime.ts`,
    `${callback}/runtime-impl.ts`,
    fresh,
    quota,
  ],
  [exchange, fresh, quota],
  [destination, quota],
  [fresh, quota],
  [quota],
])('credits only the existing Q1/Q2 signer chain at %s', (root, ...via) => {
  // The pre-existing direct OAuth config edge is inherited, not credited by
  // the new quota signer receipt.
  const inherited =
    root === exchange
      ? graph(env).set(
          exchange,
          "import { getConfiguredAppUrl, getJumiaClientId, getJumiaClientSecret } from '@/env';"
        )
      : new Map<string, string>();
  expect(findings(graph(root, ...via, ...signerTail), root, inherited)).toEqual(
    []
  );
});

it.each([
  [coordinator, reader, proofJob, proofRpc, tick, worker, quota],
  [reader],
  [proofJob, proofRpc, quota],
  [proofRpc],
  [tick, worker, quota],
  [worker],
])('credits only the existing dormant scheduler scope at %s', (root, ...via) => {
  expect(findings(graph(root, ...via, ...signerTail), root)).toEqual([]);
});

const nomination = `${lib}/web-stock-recovery-nomination.ts`;
const dormantPaths = [
  [
    nomination,
    `${lib}/web-operational-observation-store.ts`,
    `${lib}/web-operational-shops-transport.ts`,
    quota,
    ...signerTail,
  ],
  [
    nomination,
    `${lib}/web-stock-lifecycle.ts`,
    `${lib}/web-stock-authorized-reconciliation.ts`,
    `${lib}/web-stock-read-transport.ts`,
    quota,
    ...signerTail,
  ],
  [
    `${lib}/web-stock-target-issuance-store.ts`,
    `${lib}/web-stock-target-proof.ts`,
    quota,
    ...signerTail,
  ],
  [
    `${lib}/web-order-native-oauth-pass.ts`,
    `${lib}/web-order-native-oauth-notification.ts`,
    `${lib}/web-order-expo-settlement.ts`,
    env,
  ],
];

it.each(
  dormantPaths
)('pins the exact dormant path from %s via %s', (root, ...via) => {
  const files = graph(root, ...via);
  expect(findings(files, root)).toEqual([]);
  for (const part of [root, ...via].filter((path) =>
    path.startsWith(`${lib}/web-`)
  )) {
    const changed = new Map(files).set(part, `${readSource(part)}\n// drift`);
    expect(findings(changed, root)).not.toEqual([]);
  }
  const sibling = `${lib}/unreviewed-sibling.ts`;
  files.set(sibling, readSource(root));
  expect(findings(files, sibling)).not.toEqual([]);
});

it('rejects extra env getters in the lazy Expo import', () => {
  const settlement = `${lib}/web-order-expo-settlement.ts`;
  const files = graph(settlement, env).set(
    settlement,
    readSource(settlement).replace(
      '{ getExpoAccessToken }',
      '{ getExpoAccessToken, getSupabaseServiceRoleKey }'
    )
  );
  expect(findings(files, settlement)).not.toEqual([]);
});

it('keeps the two exact pre-existing CLI notification paths through the relocated Expo leaf', () => {
  expect(findings(graph(cli, orderSync, expo, admin, env), cli)).toEqual([]);
  expect(findings(graph(orderSync, expo, admin, env), orderSync)).toEqual([]);
});

it('does not let a different root borrow the relocated Expo receipts', () => {
  const sibling = `${api}/new-notifier/route.ts`;
  const files = graph(orderSync, expo, admin, env).set(
    sibling,
    "import '@/lib/jumia/order-sync';"
  );
  expect(findings(files, sibling)).toEqual(
    expect.arrayContaining([
      expect.stringContaining(
        `${sibling} -> ${orderSync} -> ${expo} -> ${env}`
      ),
      expect.stringContaining(
        `${sibling} -> ${orderSync} -> ${expo} -> ${admin} -> ${env}`
      ),
    ])
  );
});

it('rejects a coexisting branch through the existing metadata module that merges at the approved signer', () => {
  const files = graph(destination, quota, ...signerTail).set(
    metadata,
    "import { signScopedSupabaseJwt } from '@/lib/supabase/scoped-jwt';"
  );
  expect(findings(files, destination)).toEqual([
    expect.stringContaining(
      `${destination} -> ${metadata} -> ${scopedJwt} -> ${signer} -> ${env}`
    ),
  ]);
});

it('rejects a new coexisting branch even when another unapproved branch is inherited', () => {
  const oldRelay = `${lib}/old-metadata-relay.ts`;
  const newRelay = `${lib}/new-metadata-relay.ts`;
  const relayScript =
    "import { signScopedSupabaseJwt } from '@/lib/supabase/scoped-jwt';";
  const oldImport = "import './old-metadata-relay';";
  const inherited = graph(destination, ...signerTail)
    .set(metadata, oldImport)
    .set(oldRelay, relayScript);
  const current = new Map(inherited)
    .set(quota, readSource(quota))
    .set(metadata, `${oldImport} import './new-metadata-relay';`)
    .set(newRelay, relayScript);
  expect(findings(current, destination, inherited)).toEqual([
    expect.stringContaining(`${metadata} -> ${newRelay} -> ${scopedJwt}`),
  ]);
});

it('rejects a sibling borrowing the authentic quota issuer and signer bytes', () => {
  const sibling = `${api}/destination-preview/route.ts`;
  const files = graph(quota, ...signerTail).set(
    sibling,
    "import { reserveJumiaRequestSlot } from '@/lib/jumia/jumia-quota-client';"
  );
  expect(findings(files, sibling)).toEqual([expect.stringContaining(sibling)]);
});

it.each([
  "import { getSupabaseAgenticJwtPrivateJwk, getSupabaseAnonKey, getSupabaseJwtSecret, getSupabaseLegacyAnonJwt, getSupabaseServiceRoleKey } from '@/env';",
  "import { getSupabaseAgenticJwtPrivateJwk, getSupabaseAnonKey, getSupabaseJwtSecret, getSupabaseLegacyAnonJwt, getCronSecret } from '@/env';",
  "import bindings from '@/env';",
  "import * as bindings from '@/env';",
  "export { getSupabaseJwtSecret } from '@/env';",
  "const bindings = await import('@/env');",
  "import { getSupabaseJwtSecret } from '@/env'; const bindings = await import('@/env');",
])('does not credit unreviewed terminal bindings: %s', (replacement) => {
  const source = readSource(signer);
  const importPattern =
    /import \{\s*getSupabaseAgenticJwtPrivateJwk,[\s\S]*?\} from '@\/env';/;
  expect(source).toMatch(importPattern);
  const files = graph(destination, quota, ...signerTail).set(
    signer,
    source.replace(importPattern, replacement)
  );
  expect(findings(files, destination)).toEqual([
    expect.stringContaining(signer),
  ]);
});

it('does not credit altered env bytes even if the importer and chain are exact', () => {
  const files = graph(destination, quota, ...signerTail).set(
    env,
    `${readSource(env)}\nexport const unintended = process.env.SUPABASE_SERVICE_ROLE_KEY;`
  );
  expect(findings(files, destination)).toEqual([
    expect.stringContaining(signer),
  ]);
});

it('does not credit an unreviewed relay under the exact destination root', () => {
  const relay = `${lib}/quota-relay.ts`;
  const files = graph(destination, quota, ...signerTail)
    .set(
      destination,
      readSource(destination).replace(
        "from '@/lib/jumia/jumia-quota-client'",
        "from '@/lib/jumia/quota-relay'"
      )
    )
    .set(
      relay,
      "export { reserveJumiaRequestSlot } from './jumia-quota-client';"
    );
  expect(findings(files, destination)).toEqual([
    expect.stringContaining(relay),
  ]);
});

it('does not grant the hard-off order route any cron env receipt', () => {
  const disabled = `${app}/app/api/cron/jumia-order-sync/route.ts`;
  const files = graph(env).set(
    disabled,
    "import { getCronSecret } from '@/env';"
  );
  expect(findings(files, disabled)).toEqual([
    expect.stringContaining(disabled),
  ]);
});
