import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockConnect, mockEnd, mockQuery } = vi.hoisted(() => ({
  mockConnect: vi.fn(),
  mockEnd: vi.fn(),
  mockQuery: vi.fn(),
}));

vi.mock('pg', () => ({
  Client: class {
    connect = mockConnect;
    end = mockEnd;
    query = mockQuery;
  },
}));

import { walletDvaProvisionerDiagnostics } from './wallet-dva-provisioner-diagnostics';
import { createWalletDvaProvisionerExecutor } from './wallet-dva-provisioner-executor';

const configuration = {
  database: {
    certificateAuthority: 'synthetic-ca',
    host: 'db.example.test',
    login: 'baci_wallet_dva_provisioner' as const,
    name: 'postgres',
    password: 'synthetic-password',
    port: 5432,
  },
};

const input = {
  accountName: 'José Store / Zoë',
  accountNumber: '1234567890',
  bankName: 'Wéma Bank',
  bankSlug: 'wema-bank',
  consentedAt: '2026-11-22T10:00:00.000Z',
  currency: 'NGN' as const,
  customerId: '11111111-1111-4111-8111-111111111111',
  merchantId: '22222222-2222-4222-8222-222222222222',
  providerAccountId: '97',
  providerCustomerCode: 'CUS_wallet1',
  providerSubaccountCode: 'ACCT_merchant1',
  userId: '33333333-3333-4333-8333-333333333333',
};

const okSession = {
  rows: [
    {
      database_name: 'postgres',
      login_name: 'baci_wallet_dva_provisioner',
      role_name: 'baci_wallet_dva_provisioner',
      safe: true,
      tls: true,
    },
  ],
};

const codedError = (message: string, code: string) =>
  Object.assign(new Error(message), { code });

describe('wallet DVA provisioner diagnostics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConnect.mockResolvedValue(undefined);
    mockEnd.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs only safe uppercase error codes and coarse uncoded reasons via the facade', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const cases: ['connect' | 'execute', unknown, Record<string, unknown>][] = [
      [
        'execute',
        { code: '57014' },
        { reason: 'database_error', phase: 'execute', code: '57014' },
      ],
      [
        'connect',
        { cause: { code: 'ETIMEDOUT' } },
        { reason: 'database_error', phase: 'connect', code: 'ETIMEDOUT' },
      ],
      [
        'connect',
        { code: 'unsafe message with spaces' },
        { reason: 'unknown_database_error', phase: 'connect' },
      ],
      [
        'connect',
        new Error('Hostname/IP does not match certificate altnames'),
        { reason: 'tls_hostname_mismatch', phase: 'connect' },
      ],
      [
        'connect',
        new Error('unable to verify the first certificate'),
        { reason: 'tls_certificate_error', phase: 'connect' },
      ],
      [
        'connect',
        new Error('timeout expired'),
        { reason: 'connection_or_query_timeout', phase: 'connect' },
      ],
      [
        'connect',
        new Error('connection terminated unexpectedly'),
        { reason: 'connection_terminated', phase: 'connect' },
      ],
      [
        'connect',
        new Error('password authentication failed for user'),
        { reason: 'authentication_failed', phase: 'connect' },
      ],
    ];
    for (const [phase, error, expected] of cases) {
      walletDvaProvisionerDiagnostics.logFailure(phase, error);
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer unavailable',
        expected
      );
    }
  });

  it('logs sanitized config and failure diagnostics directly', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    walletDvaProvisionerDiagnostics.logConfigInvalid([
      { path: ['database', 'tlsServerName'] },
      { path: ['database', 'tlsServerName'] },
      { path: ['database', 'port'] },
    ]);
    expect(errorSpy).toHaveBeenLastCalledWith(
      'Wallet DVA writer runtime configuration invalid',
      { invalidFields: ['database.tlsServerName', 'database.port'] }
    );

    const sessionDetails = {
      rowCountOk: true,
      databaseMatch: true,
      loginMatch: false,
      roleMatch: false,
      safe: false,
      tls: true,
    };
    walletDvaProvisionerDiagnostics.logFailure(
      'verify_session',
      walletDvaProvisionerDiagnostics.createSessionVerificationError(
        sessionDetails
      )
    );
    expect(errorSpy).toHaveBeenLastCalledWith('Wallet DVA writer unavailable', {
      reason: 'session_verification_failed',
      phase: 'verify_session',
      ...sessionDetails,
    });
  });

  it('logs sanitized diagnostics without secrets or PII when executor collapses unmapped failures', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const execute = createWalletDvaProvisionerExecutor(configuration);

    await expect(execute({ ...input, accountName: '   ' })).rejects.toThrow(
      'Wallet DVA writer unavailable'
    );
    expect(errorSpy).toHaveBeenLastCalledWith('Wallet DVA writer unavailable', {
      reason: 'input_validation_failed',
      field: 'accountName',
    });

    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          database_name: 'postgres',
          login_name: 'service_role',
          role_name: 'service_role',
          safe: false,
          tls: false,
        },
      ],
    });
    await expect(execute(input)).rejects.toThrow(
      'Wallet DVA writer unavailable'
    );
    expect(errorSpy).toHaveBeenLastCalledWith(
      'Wallet DVA writer unavailable',
      expect.objectContaining({
        reason: 'session_verification_failed',
        phase: 'verify_session',
        safe: false,
        tls: false,
        loginMatch: false,
      })
    );

    const connectErrors: [unknown, Record<string, unknown>][] = [
      [
        codedError(
          'connect ECONNREFUSED postgres://baci_wallet_dva_provisioner:synthetic-password@db.example.test:5432/postgres',
          'ECONNREFUSED'
        ),
        { reason: 'database_error', phase: 'connect', code: 'ECONNREFUSED' },
      ],
      [
        codedError(
          "Hostname/IP does not match certificate's altnames",
          'ERR_TLS_CERT_ALTNAME_INVALID'
        ),
        {
          reason: 'database_error',
          phase: 'connect',
          code: 'ERR_TLS_CERT_ALTNAME_INVALID',
        },
      ],
      [
        new AggregateError(
          [codedError('connect ECONNREFUSED ::1:5432', 'ECONNREFUSED')],
          'All promises were rejected'
        ),
        { reason: 'database_error', phase: 'connect', code: 'ECONNREFUSED' },
      ],
    ];
    for (const [error, expected] of connectErrors) {
      mockConnect.mockRejectedValueOnce(error);
      await expect(execute(input)).rejects.toThrow(
        'Wallet DVA writer unavailable'
      );
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer unavailable',
        expected
      );
    }

    const executeErrors: [unknown, Record<string, unknown>][] = [
      [
        codedError(
          'canceling statement due to timeout for 1234567890 José',
          '57014'
        ),
        { reason: 'database_error', phase: 'execute', code: '57014' },
      ],
      [
        new Error(
          'unexpected failure with synthetic-password synthetic-ca CUS_wallet1 1234567890'
        ),
        { reason: 'unknown_database_error', phase: 'execute' },
      ],
    ];
    for (const [error, expected] of executeErrors) {
      mockQuery.mockResolvedValueOnce(okSession).mockRejectedValueOnce(error);
      await expect(execute(input)).rejects.toThrow(
        'Wallet DVA writer unavailable'
      );
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer unavailable',
        expected
      );
    }

    const callsBeforeMapped = errorSpy.mock.calls.length;
    mockQuery
      .mockResolvedValueOnce(okSession)
      .mockRejectedValueOnce(
        codedError('PAYSTACK_DVA_ALIAS_CONFLICT', 'P0001')
      );
    await expect(execute(input)).rejects.toThrow('PAYSTACK_DVA_ALIAS_CONFLICT');
    expect(errorSpy).toHaveBeenCalledTimes(callsBeforeMapped);

    const serializedLogs = JSON.stringify(errorSpy.mock.calls);
    for (const sensitive of [
      'synthetic-password',
      'synthetic-ca',
      'José',
      '1234567890',
      'CUS_wallet1',
      'ACCT_merchant1',
      'service_role',
      'postgres://',
    ]) {
      expect(serializedLogs).not.toContain(sensitive);
    }
  });
});
