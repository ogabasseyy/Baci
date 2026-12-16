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

describe('wallet DVA provisioner TLS forwarder identity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConnect.mockResolvedValue(undefined);
    mockEnd.mockResolvedValue(undefined);
  });

  it('omits checkServerIdentity when tlsServerName is unset', async () => {
    const row = { id: 'wallet-row' };
    mockQuery
      .mockResolvedValueOnce(okSession)
      .mockResolvedValueOnce({ rows: [{ result: row }] });

    const execute = createWalletDvaProvisionerExecutor(configuration);
    await expect(execute(input)).resolves.toBe(row);

    const ssl = mockClientConfig.mock.calls[0]?.[0] as
      | { ssl?: { checkServerIdentity?: unknown } }
      | undefined;
    expect(ssl?.ssl?.checkServerIdentity).toBeUndefined();
  });

  it('verifies TLS server identity against tlsServerName when configured for a TCP relay', async () => {
    const row = { id: 'wallet-row' };
    mockQuery
      .mockResolvedValueOnce(okSession)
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
});
