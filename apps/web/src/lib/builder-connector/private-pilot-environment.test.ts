import { expect, it } from 'vitest';
import { assertPrivateBuilderPilotServerEnvironment } from './private-pilot-environment';

it('allows NODE_ENV and unset server fields', () => {
  expect(() =>
    assertPrivateBuilderPilotServerEnvironment(
      { NODE_ENV: 'production', CLOUDFLARE_API_TOKEN: undefined },
      {}
    )
  ).not.toThrow();
});

it('rejects even blank configured server fields and legacy aliases without including their values', () => {
  expect(() =>
    assertPrivateBuilderPilotServerEnvironment(
      { NODE_ENV: 'production', CLOUDFLARE_API_TOKEN: '' },
      {
        BACI_WORKER_PROFILE: 'hosted-savings-drafts',
        PVB_SECRET_KEY: 'synthetic-private',
      }
    )
  ).toThrow(
    '❌ Invalid environment variables: CLOUDFLARE_API_TOKEN is prohibited in the private builder pilot, BACI_WORKER_PROFILE is prohibited in the private builder pilot, PVB_SECRET_KEY is prohibited in the private builder pilot'
  );
});
