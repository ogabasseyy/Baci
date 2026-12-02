import { z } from 'zod';

export const DEFAULT_RUNNER_INPUT_LIMIT = 8 * 1024 * 1024;
// Storefront Worker builds admit up to 4 MiB UTF-8 source -> 26 MiB worst-case JSON-escaped wire envelope.
export const WORKER_BUILD_RUNNER_INPUT_LIMIT = 26 * 1024 * 1024;
export const DEFAULT_RUNNER_OUTPUT_LIMIT = 16 * 1024 * 1024;
// Storefront Worker releases permit up to 16 MiB decoded JS/CSS -> 98 MiB worst-case JSON-escaped wire envelope.
export const WORKER_BUILD_RUNNER_OUTPUT_LIMIT = 98 * 1024 * 1024;

export function resolveRunnerInputLimit(kind: string): number {
  return kind === 'storefront-worker-build'
    ? WORKER_BUILD_RUNNER_INPUT_LIMIT
    : DEFAULT_RUNNER_INPUT_LIMIT;
}

export function resolveRunnerOutputLimit(kind: string): number {
  return kind === 'storefront-worker-build'
    ? WORKER_BUILD_RUNNER_OUTPUT_LIMIT
    : DEFAULT_RUNNER_OUTPUT_LIMIT;
}

export const experienceRunnerExecution = z.strictObject({
  output: z.record(z.string(), z.unknown()),
  wallMs: z.number().int().nonnegative(),
  jobId: z.string().min(1).max(200),
});
export const experienceRunnerRequest = z.strictObject({
  version: z.literal(1),
  nonce: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.number().int().positive(),
  toolchainDigest: z.string().regex(/^[a-f0-9]{64}$/),
  lane: z.enum(['owner', 'public-render']),
  kind: z.enum([
    'compile',
    'capture',
    'performance',
    'checks',
    'prerender',
    'prerender-checks',
    'prerender-build',
    'prerender-private-checks',
    'durable-public-checks',
    'storefront-worker-build',
  ]),
  payload: z.unknown(),
});

export function experienceRunnerReply(nonce: string) {
  return z.strictObject({ nonce: z.literal(nonce), output: z.unknown() });
}
