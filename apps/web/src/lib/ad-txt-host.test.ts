import { describe, expect, it } from 'vitest';
import { normalizeAdTxtHost } from './ad-txt-host';

describe('normalizeAdTxtHost', () => {
  it('normalizes casing, port suffixes, and trailing FQDN dots', () => {
    expect(normalizeAdTxtHost('Ogabassey.com:443')).toBe('ogabassey.com');
    expect(normalizeAdTxtHost('ogabassey.com.')).toBe('ogabassey.com');
    expect(normalizeAdTxtHost('  www.Ogabassey.com:8443  ')).toBe(
      'www.ogabassey.com'
    );
    expect(normalizeAdTxtHost('[::1]:3000')).toBe('[::1]');
    expect(normalizeAdTxtHost('münchen.usebaci.com')).toBe(
      'xn--mnchen-3ya.usebaci.com'
    );
  });

  it('rejects userinfo, paths, queries, fragments, commas, and internal whitespace', () => {
    for (const malformed of [
      null,
      '',
      '   ',
      'x@ogabassey.com',
      'user:pass@ogabassey.com',
      'ogabassey.com/evil',
      'ogabassey.com\\evil',
      'ogabassey.com?x=1',
      'ogabassey.com#frag',
      'ogabassey.com, evil.example',
      'ogabassey.com evil.example',
      'http://ogabassey.com',
      'ogabassey.com:99999',
    ]) {
      expect(normalizeAdTxtHost(malformed)).toBe('');
    }
  });
});
