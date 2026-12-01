import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrimaryWalletSavingsExecutor } from './primary-wallet-savings-executor';
import {
  WALLET_PAY_CUSTOMER_STATEMENTS,
  WALLET_PAY_WORKER_STATEMENTS,
} from './wallet-pay-statements';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  connect: vi.fn(),
  end: vi.fn(),
}));
vi.mock('pg', () => ({
  Client: class {
    query = mocks.query;
    connect = mocks.connect;
    end = mocks.end;
  },
}));
const integrationId = '11111111-1111-4111-8111-111111111111';
const config = {
  integrationId,
  environment: 'staging',
  database: {
    host: 'db.example.com',
    port: 5432,
    name: 'postgres',
    login: 'baci_piggyvest_primary_authorizer',
    password: 'test-only',
    certificateAuthority: 'test-ca',
  },
};
const scope = {
  integrationId,
  environment: 'staging',
  merchantId: '22222222-2222-4222-8222-222222222222',
  customerId: '33333333-3333-4333-8333-333333333333',
  userId: '44444444-4444-4444-8444-444444444444',
  businessId: 'business',
};
const pinProof = createHash('sha256').update('s5-executor-proof').digest('hex');
const _statement =
  'SELECT piggyvest_primary.reserve_savings_with_pin($1::jsonb,$2::jsonb,$3::text) AS result';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.end.mockResolvedValue(undefined);
  mocks.query
    .mockResolvedValueOnce({
      rows: [
        {
          database_name: 'postgres',
          login_name: config.database.login,
          role_name: config.database.login,
          safe: true,
          tls: true,
        },
      ],
    })
    .mockResolvedValueOnce({ rows: [{ result: { status: 'pending' } }] });
});
it('admits the wallet pay customer statements under the customer scope', async () => {
  await createPrimaryWalletSavingsExecutor(config)(
    WALLET_PAY_CUSTOMER_STATEMENTS.reserve,
    [JSON.stringify(scope), '{}', pinProof]
  );
  expect(mocks.query).toHaveBeenLastCalledWith(
    WALLET_PAY_CUSTOMER_STATEMENTS.reserve,
    [JSON.stringify(scope), '{}', pinProof]
  );
});
describe('bugfix: airtime paid from the wallet was refused by the allow-list', () => {
  // The VTU close-unpaid and VTU delivery-state statements were never
  // admitted, so closing an unpaid airtime purchase and the drain's VTU
  // settlement threw "Savings statement unavailable" in production.
  it('admits closing an unpaid VTU purchase under the customer scope', async () => {
    const request = JSON.stringify({
      transactionId: '55555555-5555-4555-8555-555555555555',
    });
    await createPrimaryWalletSavingsExecutor(config)(
      WALLET_PAY_CUSTOMER_STATEMENTS.closeUnpaidVtu,
      [JSON.stringify(scope), request]
    );
    expect(mocks.query).toHaveBeenLastCalledWith(
      WALLET_PAY_CUSTOMER_STATEMENTS.closeUnpaidVtu,
      [JSON.stringify(scope), request]
    );
  });
  it.each([
    'vtuDeliveryState',
    'petrockInFlight',
  ] as const)('admits the %s worker statement for this integration', async (key) => {
    const operationId = '55555555-5555-4555-8555-555555555555';
    await createPrimaryWalletSavingsExecutor(config)(
      WALLET_PAY_WORKER_STATEMENTS[key],
      [integrationId, 'staging', operationId]
    );
    expect(mocks.query).toHaveBeenLastCalledWith(
      WALLET_PAY_WORKER_STATEMENTS[key],
      [integrationId, 'staging', operationId]
    );
  });
  it('admits the Petrock refund statement with its lease, bound to this integration', async () => {
    const id = '55555555-5555-4555-8555-555555555555';
    const execute = createPrimaryWalletSavingsExecutor(config);
    await execute(WALLET_PAY_WORKER_STATEMENTS.failPetrockImei, [
      integrationId,
      'staging',
      id,
      '',
    ]);
    expect(mocks.query).toHaveBeenLastCalledWith(
      WALLET_PAY_WORKER_STATEMENTS.failPetrockImei,
      [integrationId, 'staging', id, '']
    );
    await expect(
      execute(WALLET_PAY_WORKER_STATEMENTS.failPetrockImei, [
        integrationId,
        'production',
        id,
        '',
      ])
    ).rejects.toThrow();
  });
});
it('admits wallet pay worker statements only for the configured integration', async () => {
  const operationId = '55555555-5555-4555-8555-555555555555';
  await createPrimaryWalletSavingsExecutor(config)(
    WALLET_PAY_WORKER_STATEMENTS.finish,
    [integrationId, 'staging', operationId, 'failed', operationId]
  );
  expect(mocks.query).toHaveBeenLastCalledWith(
    WALLET_PAY_WORKER_STATEMENTS.finish,
    [integrationId, 'staging', operationId, 'failed', operationId]
  );
  vi.clearAllMocks();
  const execute = createPrimaryWalletSavingsExecutor(config);
  await expect(
    execute(WALLET_PAY_WORKER_STATEMENTS.claim, [
      '99999999-9999-4999-8999-999999999999',
      'staging',
      operationId,
    ])
  ).rejects.toThrow();
  await expect(
    execute(WALLET_PAY_WORKER_STATEMENTS.claim, [
      integrationId,
      'production',
      operationId,
    ])
  ).rejects.toThrow();
  // A worker statement can not be smuggled in with a scope shape either.
  await expect(
    execute(WALLET_PAY_WORKER_STATEMENTS.claim, [
      JSON.stringify(scope),
      operationId,
    ])
  ).rejects.toThrow();
  expect(mocks.connect).not.toHaveBeenCalled();
});
