import { IMEI_SERVICE_TIERS } from '@baci/shared/imei';
import { expect, it } from 'vitest';
import { IMEI_SERVICE_LINKS } from './imei-service-links';

it('only links to checker tiers that accept an IMEI', () => {
  for (const tier of Object.values(IMEI_SERVICE_LINKS)) {
    expect(['imei', 'both']).toContain(IMEI_SERVICE_TIERS[tier].identifier);
  }
});
