import 'server-only';
import { constantTimeEqual } from '@/lib/constant-time-equal';
import type { JumiaEnvironment } from '@/lib/jumia/helpers';

const path = '/api/cron/jumia-order-sync';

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
      if (
        new URL(request.url).pathname !== path ||
        /[?#]/.test(request.url) ||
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

      const { failed, stockHeld } = await config.run({
        environment,
        signal: request.signal,
      });
      const incomplete = failed || stockHeld > 0;
      return Response.json(
        { status: incomplete ? 'incomplete' : 'complete', stockHeld },
        { status: incomplete ? 503 : 200 }
      );
    } catch {
      // This scheduler response never exposes provider or tenant data.
      return unavailable();
    }
  };
}
