/** Static messages only: provider responses and submitted identity never escape. */
export class OxygenClientError extends Error {
  constructor(
    public readonly code:
      | 'auth'
      | 'eligibility_timeout'
      | 'transport'
      | 'invalid'
      | 'http'
      | 'scope'
      | 'busy'
      | 'statement_link_sent'
      | 'existing_bvn'
      | 'provider_rejected'
      | 'recovery',
    public readonly status?: number,
    public readonly dispatchState: 'not_dispatched' | 'unknown' = 'unknown',
    public readonly providerMessage?: string
  ) {
    super(
      code === 'auth'
        ? 'Please sign in to your account.'
        : code === 'existing_bvn'
          ? 'Oxygen found an existing BVN profile that cannot finish selfie verification on this application. Choose another payment method or contact support.'
          : code === 'provider_rejected' && providerMessage
            ? providerMessage
            : 'Oxygen progress could not be confirmed. Check for an update.'
    );
    this.name = 'OxygenClientError';
  }
}
