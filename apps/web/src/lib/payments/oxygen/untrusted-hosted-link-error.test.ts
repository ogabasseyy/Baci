import { expect, it } from 'vitest';
import { OxygenUntrustedHostedLinkError } from './untrusted-hosted-link-error';

it('preserves default untrusted hosted link message and error name', () => {
  const error = new OxygenUntrustedHostedLinkError();
  expect(error).toBeInstanceOf(Error);
  expect(error.name).toBe('OxygenUntrustedHostedLinkError');
  expect(error.message).toBe('Untrusted hosted link');
});
