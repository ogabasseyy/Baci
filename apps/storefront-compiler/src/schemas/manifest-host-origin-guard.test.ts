import { describe, expect, it } from 'vitest';
import { validateManifestHostOrigin } from './manifest-host-origin-guard';

describe('manifest-host-origin-guard', () => {
  it('enforces isolated edge origins for full-code and tenant-bound hosts for composable', () => {
    expect(validateManifestHostOrigin('full-code', 'ogabassey')).toBeNull();
    expect(
      validateManifestHostOrigin(
        'full-code',
        'ogabassey',
        'https://ogabassey.mybaci.store'
      )
    ).toBeNull();
    expect(
      validateManifestHostOrigin(
        'full-code',
        'ogabassey',
        'https://draft-1.baci-preview.com'
      )
    ).toBeNull();
    expect(
      validateManifestHostOrigin(
        'full-code',
        'ogabassey',
        'https://ogabassey.usebaci.com'
      )
    ).toMatch(/mybaci\.store or an isolated/);
    expect(
      validateManifestHostOrigin(
        'composable',
        'ogabassey',
        'https://ogabassey.usebaci.com'
      )
    ).toBeNull();
    expect(
      validateManifestHostOrigin(
        'composable',
        'ogabassey',
        'https://other.usebaci.com'
      )
    ).toMatch(/must match merchantSlug/);
  });
});
