import { afterEach, describe, expect, it } from 'vitest';
import {
  getPublicTurnstileSiteKey,
  getTurnstileConfig,
} from './turnstile-config';

describe('turnstile-config', () => {
  const snapshot = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in snapshot)) delete process.env[key];
    }
    Object.assign(process.env, snapshot);
  });

  it('reads public site key and parses server turnstile config', () => {
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = '0xSITE';
    process.env.TURNSTILE_SECRET_KEY = '0xSECRET';
    process.env.TURNSTILE_HOSTNAMES = 'ogabassey.com, www.ogabassey.com ';

    expect(getPublicTurnstileSiteKey()).toBe('0xSITE');
    expect(getTurnstileConfig()).toEqual({
      siteKey: '0xSITE',
      secretKey: '0xSECRET',
      allowedHostnames: ['ogabassey.com', 'www.ogabassey.com'],
      configured: true,
    });
  });
});
