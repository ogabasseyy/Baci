import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { eventPipelineGovernedPaths } from './event-pipeline-governed-paths';
import {
  analyzeRpcSource,
  verifyEventPipelineBoundaries,
} from './verify-event-pipeline-boundaries';

const directory = 'apps/web/src/lib/jumia';
const quota = `${directory}/jumia-quota-client.ts`;
const scheduler = `${directory}/jumia-preflight-scheduler-client.ts`;
const tick = `${directory}/run-jumia-preflight-tick.ts`;
const page = `${directory}/run-jumia-preflight-page.ts`;
const proof = `${directory}/jumia-preflight-proof-rpc.ts`;
const job = `${directory}/run-jumia-preflight-proof-job.ts`;
const proofRead = 'read_jumia_preflight_proof_candidate';
const signer = 'apps/web/src/lib/supabase/scoped-jwt.ts';
const scoped = 'apps/web/src/lib/supabase/scoped.ts';
const repoRoot = eventPipelineGovernedPaths.repoRoot();
const currentSource = (path: string) =>
  readFileSync(join(repoRoot, path), 'utf8');

it('keeps the R3 RPC issuers outside the real general production RPC closure', () => {
  const governed = eventPipelineGovernedPaths.collect(repoRoot);
  for (const [path, names] of [
    [quota, ['reserve_jumia_request_slot']],
    [proof, [proofRead]],
    [
      scheduler,
      ['claim_jumia_export_preflight', 'finish_jumia_export_preflight'],
    ],
  ] as const) {
    const inProduction = governed.productionPaths.includes(path);
    const inInventory = governed.seedPaths.includes(path);
    expect(inProduction).toBe(false);
    expect(inInventory).toBe(false);
    expect(
      analyzeRpcSource(path, currentSource(path), inProduction, inInventory)
    ).toEqual([]);
    for (const name of names)
      expect(analyzeRpcSource(path, currentSource(path), true)).toContain(
        `${path}: unclassified RPC ${name}`
      );
  }
  expect(governed.productionPaths).not.toContain(tick);
  expect(governed.productionPaths).not.toContain(page);
  expect(governed.productionPaths).not.toContain(job);
});

function withRepository(
  run: (
    write: (path: string, source: string) => void,
    scan: () => string[],
    stage: (path: string) => void
  ) => void
) {
  const root = mkdtempSync(join(tmpdir(), 'jumia-r3-authority-'));
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const write = (path: string, source: string) => {
    const fullPath = join(root, path);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, source);
  };
  try {
    git('init', '--quiet');
    write(
      'apps/web/tools/events/fixtures/event-pipeline-path-inventory.tsv',
      currentSource(
        'apps/web/tools/events/fixtures/event-pipeline-path-inventory.tsv'
      )
    );
    for (const path of [quota, scheduler, tick, page, signer, scoped])
      write(path, currentSource(path));
    git('add', '.');
    git(
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.com',
      'commit',
      '--quiet',
      '-m',
      'R3 local capability fixture'
    );
    const sha = git('rev-parse', 'HEAD');
    const scan = () =>
      verifyEventPipelineBoundaries(root, sha, sha).filter((finding) =>
        finding.includes('Jumia R3')
      );
    run(write, scan, (path) => {
      git('add', '--', path);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

it('accepts the audited local tick and both server-only clients', () => {
  withRepository((_write, scan) => expect(scan()).toEqual([]));
});

it('rejects a raw R3 RPC from a non-governed sibling even if only staged', () => {
  withRepository((write, scan, stage) => {
    const sibling = `${directory}/unreviewed-rpc.ts`;
    write(sibling, "const name = 'reserve_jumia_request_slot'; db.rpc(name);");
    stage(sibling);
    write(sibling, 'export const safe = true;');

    expect(scan()).toContain(
      `${sibling}: Jumia R3 unauthorized RPC reserve_jumia_request_slot`
    );
  });
});

it('rejects cross-use of the quota RPC by the scheduler', () => {
  withRepository((write, scan) => {
    write(
      scheduler,
      currentSource(scheduler).replace(
        "'claim_jumia_export_preflight'",
        "'reserve_jumia_request_slot'"
      )
    );

    expect(scan()).toContain(
      `${scheduler}: Jumia R3 unauthorized RPC reserve_jumia_request_slot`
    );
  });
});

it('rejects the right RPC on a client minted for the wrong role', () => {
  withRepository((write, scan) => {
    write(
      quota,
      currentSource(quota).replace(
        "role: 'jumia_quota_reserver'",
        "role: 'jumia_preflight_worker'"
      )
    );

    expect(scan()).toContain(
      `${quota}: Jumia R3 reserve_jumia_request_slot must use the scoped jumia_quota_reserver issuer`
    );
  });
});

it('does not credit an imported signer when a local function shadows it', () => {
  withRepository((write, scan) => {
    write(
      quota,
      currentSource(quota).replace(
        '    const token = signScopedSupabaseJwt({',
        "    function signScopedSupabaseJwt() { return 'wrong-issuer'; }\n    const token = signScopedSupabaseJwt({"
      )
    );

    expect(scan()).toContain(
      `${quota}: Jumia R3 reserve_jumia_request_slot must use the scoped jumia_quota_reserver issuer`
    );
  });
});

it('rejects making the unregistered tick into a server action', () => {
  withRepository((write, scan) => {
    write(tick, `'use server';\n${currentSource(tick)}`);

    expect(scan()).toContain(`${tick}: Jumia R3 unexpected runtime entrypoint`);
  });
});

it('rejects importing the local tick from UI or through a server-side barrel', () => {
  withRepository((write, scan) => {
    const ui = 'apps/web/src/components/jumia-preview.tsx';
    const barrel = `${directory}/r3-barrel.ts`;
    write(ui, "'use client'; import '@/lib/jumia/run-jumia-preflight-tick';");
    write(barrel, "export * from './jumia-quota-client.js';");

    expect(scan()).toEqual(
      expect.arrayContaining([
        `${ui}: Jumia R3 unauthorized import of ${tick}`,
        `${barrel}: Jumia R3 unauthorized import of ${quota}`,
      ])
    );
  });
});

it('does not exempt other repository tools from the unregistered capability boundary', () => {
  withRepository((write, scan) => {
    const tool = 'apps/web/tools/events/manual-jumia-preflight.ts';
    write(tool, "import '@/lib/jumia/run-jumia-preflight-tick';");

    expect(scan()).toContain(
      `${tool}: Jumia R3 unauthorized import of ${tick}`
    );
  });
});

it('checks test-named modules only when reached from a production path', () => {
  withRepository((write, scan) => {
    const bridge = 'apps/web/src/components/bridge.test.ts';
    const relay = 'apps/web/src/components/relay.spec.ts';
    write(bridge, "export * from './relay.spec.js';");
    write(relay, "export * from '@/lib/jumia/run-jumia-preflight-tick';");
    expect(scan()).toEqual([]);

    const client = 'apps/web/src/components/checkout-preview.tsx';
    write(client, "'use client'; import './bridge.test.js';");

    expect(scan()).toContain(
      `${relay}: Jumia R3 unauthorized import of ${tick}`
    );
  });
});

it('rejects canonical issuer dependencies from the tick or page, including relative emitted forms', () => {
  withRepository((write, scan) => {
    write(tick, `${currentSource(tick)}\nimport '../supabase/scoped-jwt.js';`);
    write(page, `${currentSource(page)}\nimport '../supabase/scoped';`);

    expect(scan()).toEqual(
      expect.arrayContaining([
        `${tick}: Jumia R3 unauthorized issuer dependency ../supabase/scoped-jwt.js`,
        `${page}: Jumia R3 unauthorized issuer dependency ../supabase/scoped`,
      ])
    );
  });
});

it('rejects leaking a signer through the reviewed tick export surface', () => {
  withRepository((write, scan) => {
    write(
      tick,
      `${currentSource(tick)}\nexport { signScopedSupabaseJwt } from '@/lib/supabase/scoped-jwt';`
    );

    expect(scan()).toContain(`${tick}: Jumia R3 unreviewed export`);
  });
});

it('rejects tracked and staged raw proof authority outside the issuer', () => {
  withRepository((write, scan, stage) => {
    const raw = `${directory}/direct-rpc.ts`;
    write(raw, `const rpc = '${proofRead}'; db.rpc(rpc);`);
    stage(raw);
    write(raw, "fetch('/rest/v1/rpc/stamp_jumia_preflight_proof');");
    write(
      page,
      `${currentSource(page)}\nconst role = 'jumia_preflight_proof_writer';`
    );
    expect(scan()).toEqual(
      expect.arrayContaining([
        `${raw}: Jumia R3 unauthorized RPC ${proofRead}`,
        `${raw}: Jumia R3 unauthorized RPC stamp_jumia_preflight_proof`,
        `${page}: Jumia R3 unauthorized issuer role jumia_preflight_proof_writer`,
      ])
    );
  });
});

it('rejects proof issuer imports and transitive job registration outside their one approved edge', () => {
  withRepository((write, scan) => {
    const route = 'apps/web/src/app/api/cron/jumia-proof/route.ts';
    const barrel = `${directory}/proof-barrel.ts`;
    const tool = 'apps/web/tools/events/local-jumia-proof.ts';
    write(
      proof,
      "import 'server-only'; export function createJumiaPreflightProofRpcPorts() {}"
    );
    write(
      job,
      "import 'server-only'; import { createJumiaPreflightProofRpcPorts } from './jumia-preflight-proof-rpc'; export function runJumiaPreflightProofJob() { return null; }"
    );
    write(route, "import '@/lib/jumia/proof-barrel';");
    write(barrel, "export * from './run-jumia-preflight-proof-job.js';");
    write(tool, "import '@/lib/jumia/jumia-preflight-proof-rpc';");
    expect(scan()).toEqual(
      expect.arrayContaining([
        `${barrel}: Jumia R3 unauthorized import of ${job}`,
        `${tool}: Jumia R3 unauthorized import of ${proof}`,
      ])
    );
    expect(scan()).not.toContain(
      `${job}: Jumia R3 unauthorized import of ${proof}`
    );
  });
});
