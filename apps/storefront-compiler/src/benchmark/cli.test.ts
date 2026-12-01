import { describe, expect, it } from 'vitest';
import { formatPhase0MarkdownReport, runPhase0BenchmarkCli } from './cli';
import type { Phase0BenchmarkReport } from './run-phase0-benchmarks';

const SAMPLE_REPORT: Phase0BenchmarkReport = {
  catalogProductCount: 24,
  compiler: {
    coldCompileMs: 120,
    coldProcessP95CompileMs: 140,
    warmP50CompileMs: 42,
    warmP95CompileMs: 55,
    derivedSigkillTimeoutMs: 5000,
    workerRawBytes: 64 * 1024,
    workerGzipBytes: 18 * 1024,
    clientRawBytes: 48 * 1024,
    clientGzipBytes: 14 * 1024,
    cssRawBytes: 12 * 1024,
    cssGzipBytes: 3 * 1024,
  },
  workerdSsr: {
    true404Verified: true,
    anonCostPriceContained: true,
    spoofedTenantBlocked: true,
    routes: [
      {
        route: '/',
        expectedStatus: 200,
        observedStatus: 200,
        coldWallMs: 8,
        warmP50WallMs: 2,
        warmP95WallMs: 4,
        warmP50IsolateSsrMs: 1,
        warmP95IsolateSsrMs: 2,
        htmlBytes: 4096,
      },
      {
        route: '/products/missing',
        expectedStatus: 404,
        observedStatus: 500,
        coldWallMs: 6,
        warmP50WallMs: 2,
        warmP95WallMs: 3,
        warmP50IsolateSsrMs: 1,
        warmP95IsolateSsrMs: 1,
        htmlBytes: 1024,
      },
    ],
  },
  generationChurn: [
    {
      inventoryWritesPerMinute: 60,
      strategy: 'split-availability',
      totalRequests: 1800,
      writeCount: 180,
      catalogCacheHitRatio: 98.5,
      originCatalogRpcCalls: 4,
      originAvailabilityRpcCalls: 180,
      originGenerationReads: 360,
    },
  ],
};

describe('benchmark cli', () => {
  it('formats matched and mismatched route statuses in markdown and emits stdout on CLI success', async () => {
    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    let exitCode: number | undefined;

    await runPhase0BenchmarkCli({
      runBenchmarks: async () => SAMPLE_REPORT,
      writeStdout: (s) => stdoutChunks.push(s),
      writeStderr: (s) => stderrChunks.push(s),
      setExitCode: (c) => {
        exitCode = c;
      },
    });

    const out = stdoutChunks.join('');
    expect(out).toContain(
      '# Phase 0 Storefront Compiler & Edge Data-Plane Benchmark Report'
    );
    expect(out).toContain('| `/` | `200` |');
    expect(out).toContain('| `/products/missing` | `500` (expected `404`) |');
    expect(out).toContain('| 60/min | `split-availability` | 98.5% |');
    expect(out).not.toContain('across 96 Listing+PDP URLs');
    expect(out).toMatch(/across \d+ Listing\+PDP URLs/);
    expect(stderrChunks).toHaveLength(0);
    expect(exitCode).toBeUndefined();
    expect(formatPhase0MarkdownReport(SAMPLE_REPORT)).toContain(
      'True-404=true, AnonCostPriceContained=true, SpoofedTenantBlocked=true'
    );
  });

  it('writes failure details to stderr and sets exitCode = 1 when benchmark execution fails', async () => {
    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    let exitCode: number | undefined;

    await runPhase0BenchmarkCli({
      runBenchmarks: async () => {
        throw new Error('workerd isolate failed to boot');
      },
      writeStdout: (s) => stdoutChunks.push(s),
      writeStderr: (s) => stderrChunks.push(s),
      setExitCode: (c) => {
        exitCode = c;
      },
    });

    expect(stdoutChunks).toHaveLength(0);
    expect(stderrChunks.join('')).toContain('workerd isolate failed to boot');
    expect(exitCode).toBe(1);
  });
});
