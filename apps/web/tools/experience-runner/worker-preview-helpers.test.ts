import { describe, expect, it } from 'vitest';
import {
  matchDeclaredAssetId,
  readCookie,
  redactPreviewRequestUrl,
  safeTokenEquals,
  sanitizeWorkerHeaders,
} from './worker-preview-helpers';

describe('worker-preview-helpers', () => {
  it('strips preview credentials while matching tenant-scoped asset paths', () => {
    expect(safeTokenEquals('secret-token-1234', 'secret-token-1234')).toBe(
      true
    );
    expect(safeTokenEquals('secret-token-1234', 'other')).toBe(false);
    expect(
      readCookie('a=1; baci_worker_preview=tok123', 'baci_worker_preview')
    ).toBe('tok123');
    const headers = new Headers({
      accept: 'text/html',
      authorization: 'Bearer secret',
      cookie: 'baci_worker_preview=secret',
      referer: 'https://orbit.mybaci.store/?preview_token=secret&x=1',
      'x-baci-preview-actor': 'user-1',
    });
    expect(sanitizeWorkerHeaders(headers)).toEqual({
      accept: 'text/html',
      referer: 'https://orbit.mybaci.store/?x=1',
    });
    expect(matchDeclaredAssetId('/assets/hero', 'orbit', 'a'.repeat(64))).toBe(
      'hero'
    );
    expect(
      matchDeclaredAssetId('/assets/Hero_Upper.png', 'orbit', 'a'.repeat(64))
    ).toBeNull();
    expect(
      matchDeclaredAssetId(
        `/published/orbit/${'a'.repeat(64)}/assets/hero`,
        'orbit',
        'a'.repeat(64)
      )
    ).toBe('hero');
    expect(
      matchDeclaredAssetId(
        `/published/other/${'a'.repeat(64)}/assets/hero`,
        'orbit',
        'a'.repeat(64)
      )
    ).toBeNull();
    expect(
      redactPreviewRequestUrl('/products/phone?preview_token=secret&x=1')
    ).toBe('/products/phone?preview_token=%5BREDACTED%5D&x=1');
    expect(
      redactPreviewRequestUrl(
        'https://orbit.mybaci.store/?preview_token=secret'
      )
    ).toBe('https://orbit.mybaci.store/?preview_token=%5BREDACTED%5D');
  });
});
