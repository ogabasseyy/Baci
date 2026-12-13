import { describe, expect, it } from '@jest/globals';
import { BNPL_INJECTED_JAVASCRIPT } from './bnpl-checkout.helpers';

describe('BNPL_INJECTED_JAVASCRIPT', () => {
  it('captures resource error events so failed provider scripts are reported', () => {
    expect(BNPL_INJECTED_JAVASCRIPT).toMatch(
      /window\.addEventListener\('error',\s*function\(event\)[\s\S]*}, true\);/
    );
  });

  it('allows same-origin close bridge messages through to React Native', () => {
    expect(BNPL_INJECTED_JAVASCRIPT).toContain("'bnpl_close'");
  });

  it('captures window.open calls before native popup handling', () => {
    expect(BNPL_INJECTED_JAVASCRIPT).toContain("message: 'window.open called'");
  });
});
