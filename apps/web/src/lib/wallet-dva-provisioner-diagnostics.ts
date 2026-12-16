import 'server-only';

const SAFE_DIAGNOSTIC_CODE = /^[A-Z0-9_]{2,64}$/;

type WalletDvaWriterExecutionPhase = 'connect' | 'verify_session' | 'execute';

interface WalletDvaSessionVerificationDiagnostics {
  databaseMatch: boolean;
  loginMatch: boolean;
  roleMatch: boolean;
  rowCountOk: boolean;
  safe: boolean;
  tls: boolean;
}

class WalletDvaSessionVerificationError extends Error {
  readonly diagnostics: WalletDvaSessionVerificationDiagnostics;

  constructor(diagnostics: WalletDvaSessionVerificationDiagnostics) {
    super('Invalid wallet DVA writer session');
    this.name = 'WalletDvaSessionVerificationError';
    this.diagnostics = diagnostics;
  }
}

function readSafeCodeProperty(value: unknown): string | null {
  if (!value || typeof value !== 'object' || !('code' in value)) {
    return null;
  }
  const code = typeof value.code === 'string' ? value.code.trim() : '';
  return SAFE_DIAGNOSTIC_CODE.test(code) ? code : null;
}

function extractSafeDiagnosticCode(error: unknown): string | null {
  const directCode = readSafeCodeProperty(error);
  if (directCode) return directCode;

  if (error && typeof error === 'object') {
    if ('cause' in error) {
      const causeCode = readSafeCodeProperty(error.cause);
      if (causeCode) return causeCode;
    }
    if ('errors' in error && Array.isArray(error.errors)) {
      for (const nested of error.errors) {
        const nestedCode = readSafeCodeProperty(nested);
        if (nestedCode) return nestedCode;
      }
    }
  }

  return null;
}

function classifyUncodedDatabaseErrorReason(error: unknown): string {
  const message =
    error instanceof Error
      ? error.message
      : error &&
          typeof error === 'object' &&
          'message' in error &&
          typeof error.message === 'string'
        ? error.message
        : '';

  if (
    /hostname\/ip does not match certificate|ERR_TLS_CERT_ALTNAME_INVALID/i.test(
      message
    )
  ) {
    return 'tls_hostname_mismatch';
  }
  if (
    /unable to verify|self[- ]signed certificate|certificate has expired|unable to get local issuer certificate|certificate not yet valid/i.test(
      message
    )
  ) {
    return 'tls_certificate_error';
  }
  if (/timeout expired|timed out|statement timeout/i.test(message)) {
    return 'connection_or_query_timeout';
  }
  if (/connection terminated unexpectedly|socket hang up/i.test(message)) {
    return 'connection_terminated';
  }
  if (/password authentication failed/i.test(message)) {
    return 'authentication_failed';
  }
  return 'unknown_database_error';
}

export const walletDvaProvisionerDiagnostics = {
  createSessionVerificationError(
    diagnostics: WalletDvaSessionVerificationDiagnostics
  ): Error {
    return new WalletDvaSessionVerificationError(diagnostics);
  },

  logConfigInvalid(issues: readonly { path: readonly PropertyKey[] }[]): void {
    const invalidFields = Array.from(
      new Set(
        issues
          .map((issue) => issue.path.map(String).join('.'))
          .filter((field) => field.length > 0)
      )
    );
    console.error('Wallet DVA writer runtime configuration invalid', {
      invalidFields,
    });
  },

  logInputInvalid(field: string | null): void {
    console.error('Wallet DVA writer unavailable', {
      reason: 'input_validation_failed',
      ...(field ? { field } : {}),
    });
  },

  logFailure(phase: WalletDvaWriterExecutionPhase, error: unknown): void {
    if (error instanceof WalletDvaSessionVerificationError) {
      console.error('Wallet DVA writer unavailable', {
        reason: 'session_verification_failed',
        phase,
        ...error.diagnostics,
      });
      return;
    }

    const code = extractSafeDiagnosticCode(error);
    console.error('Wallet DVA writer unavailable', {
      reason: code
        ? 'database_error'
        : classifyUncodedDatabaseErrorReason(error),
      phase,
      ...(code ? { code } : {}),
    });
  },
} as const;
