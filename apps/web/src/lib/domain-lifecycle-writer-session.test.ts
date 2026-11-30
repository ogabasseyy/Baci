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
    login: 'baci_domain_lifecycle_writer_app',
    password: 'secret',
    certificateAuthority:
      '-----BEGIN CERTIFICATE-----\nFAKE\n-----END CERTIFICATE-----',
  },
};

describe('withVerifiedDomainLifecycleClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pgMocks.connect.mockResolvedValue(undefined);
    pgMocks.end.mockResolvedValue(undefined);
  });

  it('executes callback and closes client when least-privilege and TLS checks pass', async () => {
    pgMocks.query.mockResolvedValueOnce({
      rows: [
        {
          database_name: 'postgres',
          login_name: 'baci_domain_lifecycle_writer_app',
          role_name: 'baci_domain_lifecycle_writer_app',
          safe: true,
          tls: true,
        },
      ],
    });

    const result = await withVerifiedDomainLifecycleClient(
      runtimeConfig,
      async () => 'ok'
    );

    expect(result).toBe('ok');
    expect(pgMocks.connect).toHaveBeenCalledOnce();
    expect(pgMocks.end).toHaveBeenCalledOnce();
  });

  it('throws INVALID_WRITER_SESSION when TLS or least-privilege verification fails', async () => {
    pgMocks.query.mockResolvedValueOnce({
      rows: [
        {
          database_name: 'postgres',
          login_name: 'baci_domain_lifecycle_writer_app',
          role_name: 'baci_domain_lifecycle_writer_app',
          safe: false,
          tls: true,
        },
      ],
    });

    await expect(
      withVerifiedDomainLifecycleClient(runtimeConfig, async () => 'ok')
    ).rejects.toMatchObject({
      name: 'DomainLifecycleWriterError',
      code: 'INVALID_WRITER_SESSION',
    });
    expect(pgMocks.end).toHaveBeenCalledOnce();
  });

  it('maps database lease/state errors to typed DomainLifecycleWriterError codes', async () => {
    pgMocks.query.mockResolvedValueOnce({
      rows: [
        {
          database_name: 'postgres',
          login_name: 'baci_domain_lifecycle_writer_app',
          role_name: 'baci_domain_lifecycle_writer_app',
          safe: true,
          tls: true,
        },
      ],
    });

    await expect(
      withVerifiedDomainLifecycleClient(runtimeConfig, async () => {
        throw new Error('stale_or_invalid_operation_id');
      })
    ).rejects.toBeInstanceOf(DomainLifecycleWriterError);
  });
});
