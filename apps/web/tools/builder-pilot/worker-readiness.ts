import { request } from 'node:http';
import { setTimeout } from 'node:timers/promises';
import { runnerEndpoint } from '../experience-runner/runner-transport';
import { isValidPort } from './runtime/verifier-port';
import { verifierHost } from './runtime/verifier-wire';

const startupBudgetMs = 120_000;
const probeTimeoutMs = 2_000;

export async function waitForPilotWorkers(
  settings: { runnerEndpoint: string; verifierPort: number },
  deps: {
    fetchImpl?: typeof fetch;
    probeVerifier?: (port: number) => Promise<boolean>;
    now?: () => number;
    pause?: (ms: number) => Promise<void>;
  } = {}
) {
  const runner = runnerEndpoint(settings.runnerEndpoint);
  if (!isValidPort(settings.verifierPort)) throw Error('INVALID_PILOT_PORT');
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const pause = deps.pause ?? ((ms) => setTimeout(ms));
  const deadline = now() + startupBudgetMs;
  async function probeRunner() {
    try {
      const response = await fetchImpl(runner.href, {
        method: 'POST',
        body: '{}',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(probeTimeoutMs),
      });
      await response.body?.cancel();
      return response.status === 401;
    } catch {
      return false;
    }
  }
  function probeVerifier(port: number) {
    return new Promise<boolean>((resolve) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          path: '/v1/build',
          method: 'POST',
          signal: AbortSignal.timeout(probeTimeoutMs),
          headers: {
            host: verifierHost,
            'content-type': 'application/json',
            'content-length': 2,
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode === 401));
          res.on('error', () => resolve(false));
        }
      );
      req.on('error', () => resolve(false));
      req.end('{}');
    });
  }
  while (now() < deadline) {
    const [runnerReady, verifierReady] = await Promise.all([
      probeRunner(),
      (deps.probeVerifier ?? probeVerifier)(settings.verifierPort),
    ]);
    if (runnerReady && verifierReady) return;
    if (now() < deadline) await pause(1_000);
  }
  throw Error('PILOT_WORKERS_NOT_READY');
}
