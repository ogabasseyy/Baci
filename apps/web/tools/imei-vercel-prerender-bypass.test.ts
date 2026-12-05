import { describe, expect, it } from 'vitest';
import {
  verifyImeiVercelPrerenderBypass,
  withImeiVercelPrerenderBypass,
} from './imei-vercel-prerender-bypass';

const existing = {
  name: 'Framework metadata',
  hasAll: [{ type: 'request.header', key: 'user-agent' }],
};

describe('Ogabassey IMEI Vercel prerender bypass', () => {
  it('rejects Vercel prerender reuse even when both privacy headers pass', async () => {
    const fetchDocument: typeof fetch = async (_url, options) => {
      const signed = new Headers(options?.headers).has('cookie');
      return new Response(null, {
        headers: {
          'cache-control': signed ? 'private, no-store' : 'public, max-age=0',
          'cf-cache-status': signed ? 'DYNAMIC' : 'HIT',
          'x-vercel-cache': 'HIT',
        },
      });
    };
    await expect(
      verifyImeiVercelPrerenderBypass(fetchDocument)
    ).rejects.toThrow('Vercel HIT');
  });

  it('adds an auth-only rule without changing existing Vercel routes or rules', () => {
    const config = {
      version: 3,
      routes: [{ handle: 'filesystem' }],
      afterCacheBypass: [existing],
    };
    const updated = withImeiVercelPrerenderBypass(config);
    const [rule] = updated.afterCacheBypass;
    expect(updated.routes).toEqual(config.routes);
    expect(updated.afterCacheBypass.slice(1)).toEqual([existing]);
    expect(withImeiVercelPrerenderBypass(updated)).toEqual(updated);

    expect(rule.hasAll).toEqual([
      {
        type: 'request.header',
        key: 'cookie',
        value: { re: expect.any(String) },
      },
      {
        type: 'cache.response.header',
        key: 'x-matched-path',
        value: { re: expect.any(String) },
      },
    ]);
    const matchedPath = new RegExp(rule.hasAll[1].value.re);
    for (const path of [
      '/ogabassey.com/imei-check',
      '/ogabassey.com/imei-check/sim-lock',
      '/ogabassey.com/imei-check/blacklist',
      '/ogabassey.com/imei-check/phone-model',
      '/ogabassey.com/imei-check/icloud',
      '/ogabassey.com/imei-check/samsung',
      '/ogabassey.com/imei-check/tecno-infinix-itel',
    ]) {
      expect(matchedPath.test(path)).toBe(true);
    }
    expect(matchedPath.test('/other.example/imei-check')).toBe(false);
    expect(matchedPath.test('/ogabasseyXcom/imei-check')).toBe(false);
    expect(
      matchedPath.test('/ogabassey.com/imei-check/phone-model/extra')
    ).toBe(false);
    const cookie = new RegExp(rule.hasAll[0].value.re);
    expect(cookie.test('theme=dark; sb-project-auth-token.0=test-value')).toBe(
      true
    );
    expect(cookie.test('supabase-auth-token=test-value')).toBe(true);
    expect(cookie.test('supabase-auth-token.1=test-value')).toBe(true);
    expect(cookie.test('theme=dark')).toBe(false);
    expect(cookie.test('sb-project-auth-token-code-verifier=test-value')).toBe(
      false
    );
    expect(cookie.test('sb-project-auth-token=; theme=dark')).toBe(false);
    expect(cookie.test('theme=sb-project-auth-token=test-value')).toBe(false);
  });

  it('rejects malformed output or a full rules array', () => {
    expect(() => withImeiVercelPrerenderBypass({ version: 2 })).toThrow(
      'version 3'
    );
    expect(() =>
      withImeiVercelPrerenderBypass({ version: 3, afterCacheBypass: {} })
    ).toThrow('array');
    expect(() =>
      withImeiVercelPrerenderBypass({
        version: 3,
        afterCacheBypass: [existing, existing, existing],
      })
    ).toThrow('three');
  });
});
