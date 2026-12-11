// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeSessionHintCookie } from './write-session-hint-cookie';

describe('writeSessionHintCookie', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['https:', '1', 2592000, '1', 2592000, '; Secure'],
    ['http:', '0', 3600, '0', 3600, ''],
    ['https:', null, 3600, '', 0, '; Secure'],
  ] as const)('writes %s hint %s synchronously with the correct lifetime', (protocol, value, ttl, content, maxAge, secure) => {
    const set = vi
      .spyOn(Document.prototype, 'cookie', 'set')
      .mockImplementation(() => {});
    vi.stubGlobal('window', { location: { protocol } });
    writeSessionHintCookie('shop_hint', value, ttl, '/');
    expect(set).toHaveBeenCalledWith(
      `shop_hint=${content}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`
    );
  });
});
