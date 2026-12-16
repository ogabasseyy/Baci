import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import {
  classifyUncodedDatabaseErrorReason,
  extractSafeDiagnosticCode,
  logWalletDvaProvisionerConfigInvalid,
  logWalletDvaProvisionerFailure,
  WalletDvaSessionVerificationError,
} from './wallet-dva-provisioner-diagnostics';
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

describe('wallet DVA provisioner diagnostics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConnect.mockResolvedValue(undefined);
    mockEnd.mockResolvedValue(undefined);
  });

  it('extracts only safe uppercase error codes and classifies uncoded reasons coarsely', () => {
    expect(extractSafeDiagnosticCode({ code: '57014' })).toBe('57014');
    expect(extractSafeDiagnosticCode({ cause: { code: 'ETIMEDOUT' } })).toBe(
      'ETIMEDOUT'
    );
    expect(
      extractSafeDiagnosticCode({ code: 'unsafe message with spaces' })
    ).toBeNull();
    expect(
      classifyUncodedDatabaseErrorReason(
        new Error('Hostname/IP does not match certificate altnames')
      )
    ).toBe('tls_hostname_mismatch');
    expect(
      classifyUncodedDatabaseErrorReason(
        new Error('unable to verify the first certificate')
      )
    ).toBe('tls_certificate_error');
    expect(
      classifyUncodedDatabaseErrorReason(new Error('timeout expired'))
    ).toBe('connection_or_query_timeout');
    expect(
      classifyUncodedDatabaseErrorReason(
        new Error('password authentication failed for user')
      )
    ).toBe('authentication_failed');
  });

  it('logs sanitized config and failure diagnostics directly', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      logWalletDvaProvisionerConfigInvalid([
        { path: ['database', 'tlsServerName'] },
        { path: ['database', 'tlsServerName'] },
        { path: ['database', 'port'] },
      ]);
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer runtime configuration invalid',
        { invalidFields: ['database.tlsServerName', 'database.port'] }
      );

      logWalletDvaProvisionerFailure(
        'verify_session',
        new WalletDvaSessionVerificationError({
          rowCountOk: true,
          databaseMatch: true,
          loginMatch: false,
          roleMatch: false,
          safe: false,
          tls: true,
        })
      );
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer unavailable',
        {
          reason: 'session_verification_failed',
          phase: 'verify_session',
          rowCountOk: true,
          databaseMatch: true,
          loginMatch: false,
          roleMatch: false,
          safe: false,
          tls: true,
        }
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('logs sanitized diagnostics without secrets or PII when executor collapses unmapped failures', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const execute = createWalletDvaProvisionerExecutor(configuration);

      await expect(execute({ ...input, accountName: '   ' })).rejects.toThrow(
        'Wallet DVA writer unavailable'
      );
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer unavailable',
        { reason: 'input_validation_failed', field: 'accountName' }
      );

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

      mockConnect.mockRejectedValueOnce(
        Object.assign(
          new Error(
            'connect ECONNREFUSED postgres://baci_wallet_dva_provisioner:synthetic-password@db.example.test:5432/postgres'
          ),
          { code: 'ECONNREFUSED' }
        )
      );
      await expect(execute(input)).rejects.toThrow(
        'Wallet DVA writer unavailable'
      );
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer unavailable',
        { reason: 'database_error', phase: 'connect', code: 'ECONNREFUSED' }
      );

      mockConnect.mockRejectedValueOnce(
        Object.assign(
          new Error("Hostname/IP does not match certificate's altnames"),
          { code: 'ERR_TLS_CERT_ALTNAME_INVALID' }
        )
      );
      await expect(execute(input)).rejects.toThrow(
        'Wallet DVA writer unavailable'
      );
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer unavailable',
        {
          reason: 'database_error',
          phase: 'connect',
          code: 'ERR_TLS_CERT_ALTNAME_INVALID',
        }
      );

      mockQuery
        .mockResolvedValueOnce(okSession)
        .mockRejectedValueOnce(
          Object.assign(
            new Error('canceling statement due to timeout for 1234567890 José'),
            { code: '57014' }
          )
        );
      await expect(execute(input)).rejects.toThrow(
        'Wallet DVA writer unavailable'
      );
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer unavailable',
        { reason: 'database_error', phase: 'execute', code: '57014' }
      );

      mockConnect.mockRejectedValueOnce(
        new AggregateError(
          [
            Object.assign(new Error('connect ECONNREFUSED ::1:5432'), {
              code: 'ECONNREFUSED',
            }),
          ],
          'All promises were rejected'
        )
      );
      await expect(execute(input)).rejects.toThrow(
        'Wallet DVA writer unavailable'
      );
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer unavailable',
        { reason: 'database_error', phase: 'connect', code: 'ECONNREFUSED' }
      );

      mockQuery
        .mockResolvedValueOnce(okSession)
        .mockRejectedValueOnce(
          new Error(
            'unexpected failure with synthetic-password synthetic-ca CUS_wallet1 1234567890'
          )
        );
      await expect(execute(input)).rejects.toThrow(
        'Wallet DVA writer unavailable'
      );
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer unavailable',
        { reason: 'unknown_database_error', phase: 'execute' }
      );

      const callsBeforeMapped = errorSpy.mock.calls.length;
      mockQuery.mockResolvedValueOnce(okSession).mockRejectedValueOnce(
        Object.assign(new Error('PAYSTACK_DVA_ALIAS_CONFLICT'), {
          code: 'P0001',
        })
      );
      await expect(execute(input)).rejects.toThrow(
        'PAYSTACK_DVA_ALIAS_CONFLICT'
      );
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
    } finally {
      errorSpy.mockRestore();
    }
  });
});
