import 'server-only';
import { constantTimeEqual } from '@/lib/constant-time-equal';
import type { JumiaEnvironment } from '@/lib/jumia/helpers';

const path = '/api/cron/jumia-order-sync';
const ORDER_SYNC_BUDGET_MS = 30_000;

type WebOrderSyncJob = (scope: {
  environment: JumiaEnvironment;
  signal: AbortSignal;
}) => Promise<{ failed: boolean; stockHeld: number }>;

export function createJumiaOrderSyncPost(config: {
  enabled: () => boolean;
  getCronSecret: () => string | null | undefined;
  getEnvironment?: () => unknown;
  run?: WebOrderSyncJob;
}) {
  return async (request: Request): Promise<Response> => {
    const unavailable = () =>
      Response.json({ status: 'unavailable' }, { status: 503 });
    try {
      if (config.enabled() !== true) return unavailable();
      const secret = config.getCronSecret();
      if (!secret || /[^!-~]/.test(secret)) return unavailable();
      const authorization = request.headers.get('authorization');
      if (
        !authorization ||
        !constantTimeEqual(authorization, `Bearer ${secret}`)
      ) {
        return Response.json({ status: 'unauthorized' }, { status: 401 });
      }
      if (request.method !== 'POST') {
        return Response.json({ status: 'method-not-allowed' }, { status: 405 });
      }
      const target = request.url;
      // HTTP does not carry fragments, but constructed Request objects can.
      if (
        URL.parse(target)?.pathname !== path ||
        /[?#]/.test(target) ||
        request.body !== null
      ) {
        return Response.json({ status: 'invalid-request' }, { status: 400 });
      }
      const environment = config.getEnvironment?.();
      if (
        (environment !== 'staging' && environment !== 'production') ||
        !config.run ||
        request.signal.aborted
      )
        return unavailable();

      const startedAt = performance.now();
      const budget = new AbortController();
      const signal = AbortSignal.any([request.signal, budget.signal]);
      const timer = setTimeout(() => budget.abort(), ORDER_SYNC_BUDGET_MS);
      try {
        // Cancellation stops new work; the job still owns in-flight cleanup.
        const { failed, stockHeld } = await config.run({ environment, signal });
        const elapsed = performance.now() - startedAt;
        const incomplete =
          signal.aborted ||
          !Number.isFinite(elapsed) ||
          elapsed < 0 ||
          elapsed >= ORDER_SYNC_BUDGET_MS ||
          failed ||
          stockHeld > 0;
        return Response.json(
          { status: incomplete ? 'incomplete' : 'complete', stockHeld },
          { status: incomplete ? 503 : 200 }
        );
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Keep diagnostics free of request, credential, provider and tenant data.
      console.error('[Jumia order sync] Unexpected scheduler failure');
      return unavailable();
    }
  };
}
