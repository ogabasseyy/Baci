import { beforeEach, describe, expect, it, vi } from 'vitest';

const pgMocks = vi.hoisted(() => ({
  connect: vi.fn(),
  query: vi.fn(),
  end: vi.fn(),
}));

vi.mock('pg', () => ({
  Client: class MockClient {
    connect = pgMocks.connect;
    query = pgMocks.query;
    end = pgMocks.end;
  },
}));

import {
  DomainLifecycleWriterError,
  withVerifiedDomainLifecycleClient,
} from './domain-lifecycle-writer-session';

const runtimeConfig = {
  database: {
    host: 'db.example.internal',
    port: 5432,
    name: 'postgres',
    login: 'baci_domain_lifecycle_provisioner' as const,
    password: 'secret',
    certificateAuthority:
      '-----BEGIN CERTIFICATE-----\nFAKE\n-----END CERTIFICATE-----',
  },
};

const VALID_SESSION_ROW = {
  database_name: 'postgres',
  login_name: 'baci_domain_lifecycle_provisioner',
  role_name: 'baci_domain_lifecycle_provisioner',
  safe: true,
  tls: true,
};

describe('withVerifiedDomainLifecycleClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pgMocks.connect.mockResolvedValue(undefined);
    pgMocks.end.mockResolvedValue(undefined);
  });

  it('executes callback and closes client when least-privilege and TLS checks pass', async () => {
    pgMocks.query.mockResolvedValueOnce({ rows: [VALID_SESSION_ROW] });

    const result = await withVerifiedDomainLifecycleClient(
      runtimeConfig,
      async () => 'ok'
    );

    expect(result).toBe('ok');
    expect(pgMocks.connect).toHaveBeenCalledOnce();
    expect(pgMocks.end).toHaveBeenCalledOnce();
  });

  it.each([
    ['missing session row', []],
    ['duplicate session rows', [VALID_SESSION_ROW, VALID_SESSION_ROW]],
    [
      'mismatched database_name',
      [{ ...VALID_SESSION_ROW, database_name: 'other_db' }],
    ],
    [
      'mismatched login_name',
      [{ ...VALID_SESSION_ROW, login_name: 'other_login' }],
    ],
    ['mismatched role_name', [{ ...VALID_SESSION_ROW, role_name: 'postgres' }]],
    ['safe=false', [{ ...VALID_SESSION_ROW, safe: false }]],
    ['tls=false', [{ ...VALID_SESSION_ROW, tls: false }]],
  ])('throws INVALID_WRITER_SESSION and closes client on %s', async (_label, rows) => {
    pgMocks.query.mockResolvedValueOnce({ rows });
    const callback = vi.fn();

    await expect(
      withVerifiedDomainLifecycleClient(runtimeConfig, callback)
    ).rejects.toMatchObject({
      name: 'DomainLifecycleWriterError',
      code: 'INVALID_WRITER_SESSION',
    });
    expect(callback).not.toHaveBeenCalled();
    expect(pgMocks.end).toHaveBeenCalledOnce();
  });

  it('maps connection and session-query failures to WRITER_UNAVAILABLE and still closes client', async () => {
    pgMocks.connect.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(
      withVerifiedDomainLifecycleClient(runtimeConfig, async () => 'ok')
    ).rejects.toMatchObject({
      name: 'DomainLifecycleWriterError',
      code: 'WRITER_UNAVAILABLE',
    });
    expect(pgMocks.end).toHaveBeenCalledTimes(1);

    pgMocks.query.mockRejectedValueOnce(new Error('statement timeout'));
    await expect(
      withVerifiedDomainLifecycleClient(runtimeConfig, async () => 'ok')
    ).rejects.toMatchObject({
      name: 'DomainLifecycleWriterError',
      code: 'WRITER_UNAVAILABLE',
    });
    expect(pgMocks.end).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['stale_or_invalid_operation_id', 'STALE_OPERATION_ID'],
    ['domain_not_ready_for_routing_verification', 'NOT_READY_FOR_ROUTING'],
    ['domain_not_in_verifying_routing', 'NOT_IN_VERIFYING_ROUTING'],
    ['unexpected_db_error', 'WRITER_UNAVAILABLE'],
  ])('maps %s to %s and closes client', async (dbMessage, expectedCode) => {
    pgMocks.query.mockResolvedValueOnce({ rows: [VALID_SESSION_ROW] });

    await expect(
      withVerifiedDomainLifecycleClient(runtimeConfig, async () => {
        throw new Error(dbMessage);
      })
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof DomainLifecycleWriterError && err.code === expectedCode
    );
    expect(pgMocks.end).toHaveBeenCalledOnce();
  });
});
