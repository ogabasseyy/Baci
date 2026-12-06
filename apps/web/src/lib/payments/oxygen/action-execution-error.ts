export type OxygenExecutionErrorKind =
  | 'provider_not_sent'
  | 'provider_rejected'
  | 'provider_indeterminate'
  | 'untrusted_hosted_link'
  | 'unexpected_error';

export interface OxygenExecutionFailureMetadata {
  outcome: 'failed' | 'indeterminate';
  errorKind: OxygenExecutionErrorKind;
  operation?: string;
  httpStatus?: number;
  providerCode?: string;
  providerMessage?: string;
  providerRequestId?: string;
  durationMs?: number;
}

/**
 * Preserves safe non-PII diagnostic metadata across the runtime boundary
 * without leaking provider payloads, tokens, or raw database errors.
 */
export class OxygenActionExecutionError extends Error {
  constructor(
    message: string,
    public readonly metadata: OxygenExecutionFailureMetadata
  ) {
    super(message);
    this.name = 'OxygenActionExecutionError';
  }
}
