import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

async function readWebFilter(filterPath = '.github/filters/ci.yml') {
  const [workflow, filters] = await Promise.all([
    readFile('.github/workflows/ci.yml', 'utf8'),
    readFile(filterPath, 'utf8'),
  ]);
  const filterLines = filters.split('\n');
  const webFilterIndex = filterLines.findIndex((line) => line.trim() === 'web:');
  const webFilterIndent = webFilterIndex === -1 ? -1 : filterLines[webFilterIndex].search(/\S/);
  const webFilterLines =
    webFilterIndex === -1
      ? []
      : filterLines.slice(webFilterIndex + 1).map((line) => ({
          indent: line.search(/\S/),
          value: line.trim(),
        }));
  const webFilterEnd = webFilterLines.findIndex(
    ({ indent, value }) => value.length > 0 && indent <= webFilterIndent
  );
  const webFilter = webFilterLines
    .slice(0, webFilterEnd === -1 ? undefined : webFilterEnd)
    .map(({ value }) => value);

  return { webFilter, webFilterIndex, workflow };
}

test('the Quality Gate generates route types and reaches the tools, worker, and MCP TypeScript projects', async () => {
  const pkg = JSON.parse(await readFile('apps/web/package.json', 'utf8'));
  const toolsTsconfig = JSON.parse(await readFile('apps/web/tsconfig.tools-workers.json', 'utf8'));
  const mcpTsconfig = JSON.parse(await readFile('apps/web/tsconfig.mcp.json', 'utf8'));
  const webTsconfig = JSON.parse(await readFile('apps/web/tsconfig.json', 'utf8'));
  const configTest = await readFile('.github/scripts/resolve-ci-test-plan-config.test.mjs', 'utf8');
  const { webFilter, webFilterIndex, workflow } = await readWebFilter();

  assert.notEqual(webFilterIndex, -1);
  assert.equal(pkg.scripts.typecheck, 'next typegen && node tools/prepare-typed-navigation.mjs && tsc --noEmit && pnpm typecheck:tools-workers && pnpm typecheck:mcp && pnpm typecheck:builder-mcp && pnpm typecheck:builder-publication && pnpm typecheck:experience');
  assert.equal(pkg.scripts['typecheck:tools-workers'], 'tsc --noEmit -p tsconfig.tools-workers.json');
  assert.equal(pkg.scripts['typecheck:mcp'], 'tsc --noEmit -p tsconfig.mcp.json');
  for (const project of ['builder-mcp', 'builder-publication']) {
    assert.equal(pkg.scripts[`typecheck:${project}`], `tsc --noEmit -p tsconfig.${project}.json`);
    const config = JSON.parse(await readFile(`apps/web/tsconfig.${project}.json`, 'utf8'));
    assert.equal(config.extends, './tsconfig.json');
    assert.notEqual(config.compilerOptions.strict, false);
    assert.ok(config.include.length > 0);
  }
  assert.equal(mcpTsconfig.extends, './tsconfig.json');
  assert.equal(webTsconfig.compilerOptions.strict, true);
  assert.notEqual(mcpTsconfig.compilerOptions.strict, false);
  assert.deepEqual(mcpTsconfig.include, [
    'mcp-server/server.ts',
    'mcp-server/server-output-schema.test.ts',
    'mcp-server/product-variants-output.test.ts',
    'mcp-server/product-variants-color-evidence.test.ts',
    'mcp-server/browse-catalog-facets.test.ts',
    'mcp-server/server-cart-handoff.test.ts',
    'mcp-server/variant-attribute-text-value.test.ts',
    'mcp-server/delivery-fee-quotes.test.ts',
    'mcp-server/delivery-gigl-quotes.test.ts',
    'mcp-server/server-delivery-gigl.test.ts',
    'mcp-server/widgets/src/index.tsx',
  ]);
  assert.ok(!mcpTsconfig.exclude.includes('mcp-server'));
  assert.deepEqual(toolsTsconfig.compilerOptions.types, [
    'node', 'vitest/globals', '@testing-library/jest-dom', 'google.maps',
  ]);
  assert.deepEqual(toolsTsconfig.include, [
    'src/scripts/build-brilstash-catalogue.ts',
    'src/scripts/manage-brilstash-catalogue.ts',
    'src/scripts/verify-brilstash-feed.ts',
    'src/scripts/refresh-brilstash-full.ts',
    'src/scripts/refresh-brilstash-full.test.ts',
    '../../tools/staging/prefunded-card/treasury-snapshot-cli.ts',
    '../../tools/staging/prefunded-card/treasury-snapshot-cli.test.ts',
    'tools/events/**/*.ts',
    'tools/db/**/*.ts',
    'tools/imei-vercel-prerender-bypass.ts',
    'tools/imei-vercel-prerender-bypass.test.ts',
    'tools/piggyvest-capture-replay/**/*.ts',
    'tools/cost/**/*.ts',
    'tools/messaging/**/*.ts',
    'src/scripts/process-domain-events.ts',
    'src/scripts/process-merchant-onboarding-emails.ts',
    'src/scripts/process-merchant-onboarding-emails.test.ts',
    'src/scripts/process-domain-events.test.ts',
    'src/scripts/domain-event-worker-message.ts',
    'src/scripts/domain-event-worker-batch.ts',
    'src/scripts/domain-event-worker-batch.test.ts',
    'src/scripts/domain-event-worker.ts',
    'src/scripts/domain-event-worker.test.ts',
    'src/scripts/process-event-deliveries.ts',
    'src/scripts/process-event-deliveries.test.ts',
    'src/scripts/event-delivery-claim-batch-size.ts',
    'src/scripts/event-delivery-claim-batch-size.test.ts',
    'src/scripts/process-claimed-event-delivery.ts',
    'src/scripts/process-claimed-event-delivery.test.ts',
    'src/scripts/event-delivery-worker.ts',
    'src/scripts/event-delivery-worker.test.ts',
    'src/lib/imei-providers/petrock/run-petrock-reconciliation.ts',
    'src/lib/imei-providers/petrock/run-petrock-reconciliation.test.ts',
    'src/lib/quiz/finalize-due-quiz-events.ts',
    'src/lib/quiz/finalize-due-quiz-events.test.ts',
    'src/scripts/process-petrock-reconciliation.ts',
    'src/scripts/process-petrock-reconciliation.test.ts',
    'src/scripts/process-gigl-tracking.ts',
    'src/scripts/process-gigl-tracking.test.ts',
    'src/scripts/verify-gigl-tracking-worker-capability.ts',
    'src/scripts/verify-gigl-tracking-worker-capability.test.ts',
    'src/scripts/process-quiz-finalization.ts',
    'src/scripts/process-quiz-finalization.test.ts',
    'src/scripts/piggyvest-webhook-capture-drain-cli.ts',
    'src/scripts/piggyvest-webhook-capture-drain-cli.test.ts',
    'src/scripts/piggyvest-webhook-capture-drain-cli.graph.test.ts',
  ]);
  assert.ok(!toolsTsconfig.include.includes('tools/**/*.ts'));
  assert.ok(
    webFilter.includes("- '.github/scripts/tools-worker-typecheck-contract.test.mjs'")
  );
  assert.ok(webFilter.includes("- 'vercel.json'"));
  const { webFilter: deployWebFilter } = await readWebFilter(
    '.github/filters/deploy.yml'
  );
  assert.ok(deployWebFilter.includes("- 'vercel.json'"));
  assert.match(workflow, /filters: \.github\/filters\/ci\.yml/);
  assert.match(configTest, /import '\.\/tools-worker-typecheck-contract\.test\.mjs';/);
  assert.match(workflow, /node --test [^\n]*resolve-ci-test-plan-config\.test\.mjs/);
  assert.match(workflow, /pnpm turbo typecheck/);
});

test('bugfix: CI runner script changes trigger the web quality gate', async () => {
  const { webFilter } = await readWebFilter();

  for (const file of [
    '.github/scripts/resolve-ci-non-web-test-filters.mjs',
    '.github/scripts/resolve-ci-non-web-test-filters.test.mjs',
    '.github/scripts/run-ci-non-web-tests.mjs',
    '.github/scripts/run-ci-non-web-tests.test.mjs',
  ]) {
    assert.ok(
      webFilter.includes(`- '${file}'`),
      `${file} must trigger the web quality gate`
    );
  }
});

test('full web shards install the isolated builder auth lockfile before fixture collection', async () => {
  const workflow = await readFile('.github/workflows/ci.yml', 'utf8');
  const shard = workflow.split('  quality-test-web:')[1].split('  quality-db-replay:')[0];
  const typecheck = workflow.split('  quality-typecheck:')[1].split('  quality-test:')[0];
  const install = 'pnpm --dir apps/web/tools/builder-auth install --frozen-lockfile';
  assert.ok(shard.indexOf(install) >= 0);
  assert.ok(shard.indexOf(install) < shard.indexOf('Run web vitest shard'));
  assert.ok(typecheck.indexOf(install) >= 0);
  assert.ok(typecheck.indexOf(install) < typecheck.indexOf('Run Typecheck'));
  const authTests = 'pnpm --dir apps/web/tools/builder-auth test';
  assert.ok(typecheck.indexOf(authTests) > typecheck.indexOf(install));
  assert.ok(typecheck.indexOf(authTests) < typecheck.indexOf('Run Typecheck'));
  assert.ok(typecheck.includes('node --import tsx --test --test-concurrency=1 tools/builder-pilot/*.node.test.ts'));
  const pkg = JSON.parse(await readFile('apps/web/tools/builder-auth/package.json', 'utf8'));
  assert.ok(pkg.dependencies['oidc-provider']);
  assert.equal(pkg.devDependencies.tsx, '4.22.4');
  assert.match(pkg.scripts.test, /node --import tsx --test/);
  assert.match(await readFile('apps/web/tools/builder-auth/pnpm-lock.yaml', 'utf8'), /oidc-provider:/);
  assert.match(await readFile('apps/web/tools/builder-auth/pnpm-workspace.yaml', 'utf8'), /esbuild: true/);
});

test('experience checks cover runner, authoring, commerce, durable and performance projects',async()=>{
 const pkg=JSON.parse(await readFile(new URL('../../apps/web/package.json',import.meta.url),'utf8'));
 assert.equal(pkg.scripts['typecheck:experience'],['runner','authoring','commerce','durable','performance'].map(name=>`tsc --noEmit -p tsconfig.experience-${name}.json`).join(' && '));
});
