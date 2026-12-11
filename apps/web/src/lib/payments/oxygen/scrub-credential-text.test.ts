import { describe, expect, it } from 'vitest';
import { scrubOxygenCredentialText } from './scrub-credential-text';

describe('scrubOxygenCredentialText', () => {
  it('strips full Authorization schemes and credential key-value pairs', () => {
    expect(
      scrubOxygenCredentialText(
        'Policy rejected Authorization: Basic dXNlcjpwYXNz and Proxy-Authorization: Bearer tok123'
      )
    ).toBe('Policy rejected credential [redacted] and credential [redacted]');
    expect(scrubOxygenCredentialText('Bearer abc.def.ghi')).toBe(
      'Bearer [redacted]'
    );
    expect(
      scrubOxygenCredentialText('secret="my-secret" token=xyz123, retry')
    ).toBe('credential [redacted] credential [redacted], retry');
  });

  it('preserves plain English uses of Basic without authorization headers', () => {
    expect(scrubOxygenCredentialText('Basic account check failed')).toBe(
      'Basic account check failed'
    );
  });
});
