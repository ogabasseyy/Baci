import { readFileSync } from 'node:fs';
import type { PeerCertificate } from 'node:tls';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockConnect, mockEnd, mockQuery, mockClientConfig } = vi.hoisted(
  () => ({
    mockConnect: vi.fn(),
    mockEnd: vi.fn(),
    mockQuery: vi.fn(),
    mockClientConfig: vi.fn(),
  })
);

vi.mock('pg', () => ({
  Client: class {
    constructor(configuration: unknown) {
      mockClientConfig(configuration);
    }

    connect = mockConnect;

    end = mockEnd;

    query = mockQuery;
  },
}));

import {
  createWalletDvaProvisionerExecutor,
  WALLET_DVA_PROVISIONER_STATEMENT,
} from './wallet-dva-provisioner-executor';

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

describe('wallet DVA provisioner executor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConnect.mockResolvedValue(undefined);
    mockEnd.mockResolvedValue(undefined);
  });

  it('uses one fixed statement only after verifying the dedicated TLS role', async () => {
    const row = { id: 'wallet-row' };
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            database_name: 'postgres',
            login_name: 'baci_wallet_dva_provisioner',
            role_name: 'baci_wallet_dva_provisioner',
            safe: true,
            tls: true,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ result: row }] });

    const execute = createWalletDvaProvisionerExecutor(configuration);
    await expect(execute(input)).resolves.toBe(row);

    expect(mockQuery).toHaveBeenNthCalledWith(
      2,
      WALLET_DVA_PROVISIONER_STATEMENT,
      [
        input.userId,
        input.customerId,
        input.merchantId,
        input.providerCustomerCode,
        input.providerSubaccountCode,
        input.providerAccountId,
        input.accountNumber,
        input.accountName,
        input.bankName,
        input.bankSlug,
        input.currency,
        input.consentedAt,
      ]
    );
    expect(mockClientConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        application_name: 'baci-wallet-dva-provisioner',
        user: 'baci_wallet_dva_provisioner',
        ssl: expect.objectContaining({ rejectUnauthorized: true }),
      })
    );
    const ssl = mockClientConfig.mock.calls[0]?.[0] as
      | { ssl?: { checkServerIdentity?: unknown } }
      | undefined;
    expect(ssl?.ssl?.checkServerIdentity).toBeUndefined();
  });

  it('verifies TLS server identity against tlsServerName when configured for a TCP relay', async () => {
    const row = { id: 'wallet-row' };
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            database_name: 'postgres',
            login_name: 'baci_wallet_dva_provisioner',
            role_name: 'baci_wallet_dva_provisioner',
            safe: true,
            tls: true,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ result: row }] });

    const execute = createWalletDvaProvisionerExecutor({
      database: {
        ...configuration.database,
        host: 'pg-relay.usebaci.com',
        port: 15432,
        tlsServerName: 'db.aivqthbxdshhltbwipbr.supabase.co',
      },
    });
    await expect(execute(input)).resolves.toBe(row);

    const clientConfig = mockClientConfig.mock.calls[0]?.[0] as
      | {
          ssl?: {
            checkServerIdentity?: (
              host: string,
              cert: PeerCertificate
            ) => Error | undefined;
          };
        }
      | undefined;
    expect(typeof clientConfig?.ssl?.checkServerIdentity).toBe('function');

    const matchingCert = {
      subject: { CN: 'db.aivqthbxdshhltbwipbr.supabase.co' },
      subjectaltname: 'DNS:db.aivqthbxdshhltbwipbr.supabase.co',
    } as PeerCertificate;
    expect(
      clientConfig?.ssl?.checkServerIdentity?.(
        'pg-relay.usebaci.com',
        matchingCert
      )
    ).toBeUndefined();
    expect(
      clientConfig?.ssl?.checkServerIdentity?.('pg-relay.usebaci.com', {
        subject: { CN: 'wrong.example.com' },
        subjectaltname: 'DNS:wrong.example.com',
      } as PeerCertificate)
    ).toBeInstanceOf(Error);
  });

  it('logs sanitized diagnostics without secrets or PII when collapsing unmapped failures', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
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

    try {
      const execute = createWalletDvaProvisionerExecutor(configuration);

      // 1. Input validation failure
      await expect(
        execute({
          ...input,
          accountName: '   ',
        })
      ).rejects.toThrow('Wallet DVA writer unavailable');
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer unavailable',
        {
          reason: 'input_validation_failed',
          field: 'accountName',
        }
      );

      // 2. Session verification failure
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

      // 3. Connect failure with ECONNREFUSED and sensitive message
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
        {
          reason: 'database_error',
          phase: 'connect',
          code: 'ECONNREFUSED',
        }
      );

      // 4. TLS error with ERR_TLS_CERT_ALTNAME_INVALID
      mockConnect.mockRejectedValueOnce(
        Object.assign(
          new Error(
            "Hostname/IP does not match certificate's altnames: Host: pg-relay.usebaci.com"
          ),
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

      // 5. Execute failure with PG SQLSTATE 57014 and PII in message
      mockQuery
        .mockResolvedValueOnce(okSession)
        .mockRejectedValueOnce(
          Object.assign(
            new Error(
              'canceling statement due to statement timeout for account 1234567890 José Store'
            ),
            { code: '57014' }
          )
        );
      await expect(execute(input)).rejects.toThrow(
        'Wallet DVA writer unavailable'
      );
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer unavailable',
        {
          reason: 'database_error',
          phase: 'execute',
          code: '57014',
        }
      );

      // 6. AggregateError (Node Happy Eyeballs connect failure) extracts nested code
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
        {
          reason: 'database_error',
          phase: 'connect',
          code: 'ECONNREFUSED',
        }
      );

      // 7. Uncoded error with secrets/PII in message must never leak raw message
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
        {
          reason: 'unknown_database_error',
          phase: 'execute',
        }
      );

      // 8. Mapped conflict errors do not log writer unavailable diagnostics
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

      // Ensure no logged call ever contained secrets or customer PII
      const serializedLogs = JSON.stringify(errorSpy.mock.calls);
      for (const sensitive of [
        'synthetic-password',
        'synthetic-ca',
        'José Store',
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

  it('fails closed before the write when session identity is not the exact worker login', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          database_name: 'postgres',
          login_name: 'service_role',
          role_name: 'service_role',
          safe: false,
          tls: true,
        },
      ],
    });

    await expect(
      createWalletDvaProvisionerExecutor(configuration)(input)
    ).rejects.toThrow('Wallet DVA writer unavailable');
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid provider data before opening a database connection', async () => {
    await expect(
      createWalletDvaProvisionerExecutor(configuration)({
        ...input,
        accountName: '   ',
      })
    ).rejects.toThrow('Wallet DVA writer unavailable');
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it.each([
    '',
    '   ',
    'bad\u0007slug',
  ])('rejects an empty or control-character bank slug (%j) before connecting', async (bankSlug) => {
    await expect(
      createWalletDvaProvisionerExecutor(configuration)({
        ...input,
        bankSlug,
      })
    ).rejects.toThrow('Wallet DVA writer unavailable');
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it.each([
    '',
    'paystack-id-1',
    '123456789012345678901',
  ])('rejects non-numeric or overlong providerAccountId (%j) before connecting', async (providerAccountId) => {
    await expect(
      createWalletDvaProvisionerExecutor(configuration)({
        ...input,
        providerAccountId,
      })
    ).rejects.toThrow('Wallet DVA writer unavailable');
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it('maps SQLSTATE P0001 conflict codes with detail suffixes and preserves 22023/42501 validation rejections', async () => {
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
    const execute = createWalletDvaProvisionerExecutor(configuration);

    mockQuery.mockResolvedValueOnce(okSession).mockRejectedValueOnce(
      Object.assign(new Error('ERROR: PAYSTACK_DVA_ALIAS_CONFLICT: active'), {
        code: 'P0001',
      })
    );
    await expect(execute(input)).rejects.toThrow('PAYSTACK_DVA_ALIAS_CONFLICT');

    mockQuery.mockResolvedValueOnce(okSession).mockRejectedValueOnce(
      Object.assign(new Error('invalid_wallet_dva_arguments'), {
        code: '22023',
      })
    );
    await expect(execute(input)).rejects.toThrow(
      'invalid_wallet_dva_arguments'
    );

    mockQuery.mockResolvedValueOnce(okSession).mockRejectedValueOnce(
      Object.assign(new Error('wallet_dva_owner_or_merchant_mismatch'), {
        code: '42501',
      })
    );
    await expect(execute(input)).rejects.toThrow(
      'wallet_dva_owner_or_merchant_mismatch'
    );

    mockQuery.mockResolvedValueOnce(okSession).mockRejectedValueOnce(
      Object.assign(new Error('PAYSTACK_DVA_ALIAS_CONFLICT'), {
        code: '42P01',
      })
    );
    await expect(execute(input)).rejects.toThrow(
      'Wallet DVA writer unavailable'
    );
  });

  it('pins the shared wallet DVA alias trigger and writer SQL argument checks', () => {
    const aliasSql = readFileSync(
      `${process.cwd()}/../../supabase/migrations/20260825010000_serialize_paystack_dva_cross_flow_aliases.sql`,
      'utf8'
    );
    const repairSql = readFileSync(
      `${process.cwd()}/../../supabase/migrations/20260827050000_repair_paystack_dva_alias_snapshot_guards.sql`,
      'utf8'
    );
    const writerSql = readFileSync(
      `${process.cwd()}/../../supabase/migrations/20261122064203_wallet_dva_restricted_writer.sql`,
      'utf8'
    );

    expect(aliasSql).toContain(
      'CREATE OR REPLACE FUNCTION public.guard_wallet_paystack_dva_alias()'
    );
    expect(aliasSql).toContain(
      "ERRCODE = 'P0001', MESSAGE = 'PAYSTACK_DVA_ALIAS_CONFLICT'"
    );
    expect(repairSql).toContain(
      'CREATE TRIGGER guard_wallet_paystack_dva_alias'
    );
    expect(repairSql).toContain('ON public.customer_wallet_payment_accounts');
    expect(writerSql).toContain("p_provider_account_id !~ '^[0-9]{1,20}$'");
    expect(writerSql).toContain("pg_catalog.btrim(p_bank_slug) = ''");
    expect(writerSql).not.toMatch(/\bALTER\s+ROLE\s+baci_wallet_dva_writer\b/i);
    const assertRoleBlock = writerSql.match(
      /DO \$assert_role\$[\s\S]*?\$assert_role\$;/
    )?.[0];
    expect(assertRoleBlock).toBeDefined();
    expect(assertRoleBlock).toContain('FROM pg_catalog.pg_roles');
    expect(assertRoleBlock).toContain('NOT rolcanlogin');
    expect(assertRoleBlock).toContain('NOT rolsuper');
    expect(assertRoleBlock).toContain('NOT rolbypassrls');
    expect(assertRoleBlock).toContain('NOT rolcreaterole');
    expect(assertRoleBlock).toContain('NOT rolcreatedb');
    expect(assertRoleBlock).toContain('NOT rolreplication');
    expect(assertRoleBlock).toContain("USING ERRCODE = '42501'");
  });
});
