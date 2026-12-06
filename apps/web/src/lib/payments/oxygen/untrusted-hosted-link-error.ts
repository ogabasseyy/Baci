/** Thrown when Oxygen returns a hosted URL outside the trusted host allowlist. */
export class OxygenUntrustedHostedLinkError extends Error {
  constructor(message = 'Untrusted hosted link') {
    super(message);
    this.name = 'OxygenUntrustedHostedLinkError';
  }
}
