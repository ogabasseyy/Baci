import { registerHooks } from 'node:module';

const scenario = process.env.QUIZ_LOCAL_BURST_TEST_CASE;
const log = (operation, details) =>
  console.error(JSON.stringify({ operation, details }));

let projectionReads = 0;
const wallTime = Date.now();
Date.now = () =>
  wallTime +
  (scenario === 'projection-timeout' && projectionReads ? 15_001 : 0);

globalThis.fetch = (url, init) => {
  log('admit', { path: url.pathname, body: JSON.parse(init.body) });
  return Response.json({ ticket: 'fixture-ticket' });
};

globalThis.quizLocalBurstTest = {
  build: () => ({ outputFiles: [{ text: '// Worker test stand-in' }] }),
  Miniflare: class {
    ready = Promise.resolve(new URL('http://127.0.0.1:12345'));
    constructor(options) {
      log('runtime', {
        host: options.host,
        rankOptIn: options.bindings.QUIZ_PUBLISHED_RANK_READS_ENABLED,
      });
    }
    getDurableObjectNamespace(binding) {
      return {
        idFromName: (id) => id,
        get: (id) => ({
          fetch: (address, init) => {
            if (binding === 'QUIZ_PUBLISHED_RANK_REPLICA') {
              projectionReads++;
              log('projection', { id, address });
              return new Response(null, {
                status: scenario === 'projection-timeout' ? 404 : 200,
              });
            }
            log('seed', {
              binding,
              id,
              path: new URL(address).pathname,
              body: JSON.parse(init.body),
            });
            return new Response(null, {
              status: scenario === 'seed-failure' ? 500 : 200,
            });
          },
        }),
      };
    }
    dispose() {
      log('dispose', {});
    }
  },
  measureMixedBurst: ({
    port,
    eventId,
    waves,
    wavesPerSecond,
    maxInFlight,
  }) => {
    log('measure', { port, eventId, waves, wavesPerSecond, maxInFlight });
    return {
      routes: {
        live: {
          httpFailures: scenario === 'http-failure' ? 1 : 0,
          transportFailures: 0,
          harnessDrops: 0,
        },
      },
    };
  },
};

const mocked = new Map([
  ['esbuild', 'build'],
  ['miniflare', 'Miniflare'],
  ['./mixed-read-admission-burst.mjs', 'measureMixedBurst'],
]);

registerHooks({
  resolve(specifier, context, nextResolve) {
    const symbol = mocked.get(specifier);
    if (symbol && context.parentURL?.endsWith('/local-mixed-burst.mjs')) {
      return {
        url: `data:text/javascript,export const ${symbol} = globalThis.quizLocalBurstTest.${symbol};`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});
