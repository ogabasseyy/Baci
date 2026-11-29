import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateOgabasseyBackingCatalog } from './ogabassey-catalog-fixture';
import {
  type Phase0BenchmarkReport,
  runPhase0Benchmarks,
} from './run-phase0-benchmarks';

function resolveSimulatedDistinctUrlCount(
  report: Phase0BenchmarkReport
): number {
  const recorded = report.generationChurn[0]?.distinctRouteCount;
  if (
    typeof recorded === 'number' &&
    Number.isSafeInteger(recorded) &&
    recorded > 0
  ) {
    return recorded;
  }
  if (
    !Number.isSafeInteger(report.catalogProductCount) ||
    report.catalogProductCount < 1
  ) {
    return 6;
  }
  const publishedPdps = generateOgabasseyBackingCatalog(
    Math.min(report.catalogProductCount, 200)
  )
    .filter((p) => p.isPublished)
    .slice(0, 90).length;
  return 6 + publishedPdps;
}

export function formatPhase0MarkdownReport(
  report: Phase0BenchmarkReport
): string {
  const { compiler, workerdSsr, generationChurn } = report;
  const distinctUrls = resolveSimulatedDistinctUrlCount(report);
  const routeRows = workerdSsr.routes
    .map((r) => {
      const obs = r.observedStatus ?? r.expectedStatus;
      const statusCell =
        obs === r.expectedStatus
          ? `\`${obs}\``
          : `\`${obs}\` (expected \`${r.expectedStatus}\`)`;
      return `| \`${r.route}\` | ${statusCell} | ${r.coldWallMs} ms | ${r.warmP50WallMs} ms | ${r.warmP95WallMs} ms | ${r.warmP50IsolateSsrMs} ms | ${r.warmP95IsolateSsrMs} ms | ${(r.htmlBytes / 1024).toFixed(1)} KiB |`;
    })
    .join('\n');

  const churnRows = generationChurn
    .map(
      (c) =>
        `| ${c.inventoryWritesPerMinute}/min | \`${c.strategy}\` | ${c.catalogCacheHitRatio}% | ${c.originCatalogRpcCalls} | ${c.originAvailabilityRpcCalls} | ${c.originGenerationReads} |`
    )
    .join('\n');

  return [
    '# Phase 0 Storefront Compiler & Edge Data-Plane Benchmark Report',
    '',
    `- **Catalog Scale:** ${report.catalogProductCount} products (Ogabassey multi-variant fixture)`,
    `- **Compile Cold / Warm p50 / Warm p95:** ${compiler.coldCompileMs} ms / ${compiler.warmP50CompileMs} ms / ${compiler.warmP95CompileMs} ms`,
    `- **Derived Hard SIGKILL Timeout (\`max(5 * p95, 5000ms)\`):** ${compiler.derivedSigkillTimeoutMs} ms`,
    `- **Worker SSR Bundle (\`worker.mjs\`):** ${(compiler.workerRawBytes / 1024).toFixed(1)} KiB raw / ${(compiler.workerGzipBytes / 1024).toFixed(1)} KiB gzip`,
    `- **Client Hydration Bundle (\`client.js\`):** ${(compiler.clientRawBytes / 1024).toFixed(1)} KiB raw / ${(compiler.clientGzipBytes / 1024).toFixed(1)} KiB gzip (budget <= 150 KiB)`,
    `- **Tailwind v4 CSS Bundle (\`styles.css\`):** ${(compiler.cssRawBytes / 1024).toFixed(1)} KiB raw / ${(compiler.cssGzipBytes / 1024).toFixed(1)} KiB gzip (budget <= 50 KiB)`,
    `- **Security Proofs:** True-404=${workerdSsr.true404Verified}, AnonCostPriceContained=${workerdSsr.anonCostPriceContained}, SpoofedTenantBlocked=${workerdSsr.spoofedTenantBlocked}`,
    '',
    '## `workerd` (Miniflare) Edge SSR + Outbound Latency',
    '',
    '| Route | Status | Cold Wall | Warm p50 Wall | Warm p95 Wall | Isolate SSR p50 | Isolate SSR p95 | HTML Size |',
    '|---|---|---|---|---|---|---|---|',
    routeRows,
    '',
    `## Generation-Churn Write-Load Simulation (1,800 req / 180s across ${distinctUrls} Listing+PDP URLs)`,
    '',
    '| Inventory Writes | Strategy | Catalog Cache Hit Ratio | Full Catalog RPCs | Lightweight Availability RPCs | Generation Samples |',
    '|---|---|---|---|---|---|',
    churnRows,
    '',
  ].join('\n');
}

export interface Phase0BenchmarkCliDeps {
  runBenchmarks?: () => Promise<Phase0BenchmarkReport>;
  writeStdout?: (chunk: string) => void;
  writeStderr?: (chunk: string) => void;
  setExitCode?: (code: number) => void;
}

export async function runPhase0BenchmarkCli(
  deps: Phase0BenchmarkCliDeps = {}
): Promise<void> {
  const run = deps.runBenchmarks ?? runPhase0Benchmarks;
  const out = deps.writeStdout ?? ((s: string) => process.stdout.write(s));
  const err = deps.writeStderr ?? ((s: string) => process.stderr.write(s));
  const setCode =
    deps.setExitCode ??
    ((c: number) => {
      process.exitCode = c;
    });
  try {
    const report = await run();
    out(`${formatPhase0MarkdownReport(report)}\n`);
  } catch (error: unknown) {
    err(
      `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`
    );
    setCode(1);
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  void runPhase0BenchmarkCli();
}
