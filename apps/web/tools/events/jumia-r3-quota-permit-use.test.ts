import { expect, it } from 'vitest';
import { parseEventPipelineTypeScriptSource } from '../../src/lib/events/event-pipeline-typescript-source';
import { jumiaR3QuotaPermitUse } from './jumia-r3-quota-permit-use';

const reserve = 'reserveJumiaRequestSlot';
const destination = `import { authorizeJumiaMetadata } from '@/lib/jumia/metadata-request';
  import { ${reserve} } from '@/lib/jumia/jumia-quota-client';
  export async function GET(request) {
    const auth = await authorizeJumiaMetadata(request, true);
    const client = auth.client;
    return client.getRetainedDestinationShops({
      environment: process.env.JUMIA_ENVIRONMENT,
      signal: request.signal,
      reserveVendorSlot: ${reserve},
    });
  }`;
const checkDestination = (source: string) =>
  jumiaR3QuotaPermitUse.validPermitUse(
    parseEventPipelineTypeScriptSource('route.ts', source),
    reserve
  );

it('accepts handing the exact destination client a retained shops reservation', () => {
  expect(checkDestination(destination)).toBe(true);
});

it.each([
  [
    'a forged client',
    'const client = auth.client',
    'const client = untrusted.client',
  ],
  [
    'an unauthorized lookup',
    'authorizeJumiaMetadata(request, true)',
    'authorizeJumiaMetadata(request, false)',
  ],
  [
    'a substitute authorizer',
    "from '@/lib/jumia/metadata-request'",
    "from './other-authorizer'",
  ],
  [
    'a different cancellation signal',
    'signal: request.signal',
    'signal: request.otherSignal',
  ],
])('rejects passing the permit to %s', (_title, from, to) => {
  expect(checkDestination(destination.replace(from, to))).toBe(false);
});

it('rejects a shadowed destination client even inside the reviewed GET', () => {
  const shadowed = destination
    .replace('return client.', '{ const client = otherClient; return client.')
    .replace('    });', '    }); }');
  expect(checkDestination(shadowed)).toBe(false);
});

it('rejects a local function shadowing the real destination authorizer', () => {
  const shadowed = destination
    .replace(
      'const auth',
      '{ function authorizeJumiaMetadata() { return forgedAuth; } const auth'
    )
    .replace('    });', '    }); }');
  expect(checkDestination(shadowed)).toBe(false);
});

it('rejects cancellation from a shadowed request', () => {
  const shadowed = destination
    .replace('return client.', '{ const request = otherRequest; return client.')
    .replace('    });', '    }); }');
  expect(checkDestination(shadowed)).toBe(false);
});

it.each([
  "'staging'",
  'getJumiaEnvironment()',
  'request.headers.get("x-environment")',
  'process.env.OTHER_ENVIRONMENT',
  'process.env.JUMIA_ENVIRONMENT ?? "staging"',
])('rejects environment %s in place of the explicit server setting', (environment) => {
  expect(
    checkDestination(
      destination.replace('process.env.JUMIA_ENVIRONMENT', environment)
    )
  ).toBe(false);
});

it('rejects a local process object shadowing the explicit server setting', () => {
  const source = destination.replace(
    'const auth',
    'const process = { env: { JUMIA_ENVIRONMENT: request.environment } }; const auth'
  );
  expect(checkDestination(source)).toBe(false);
});
