import { describe, expect, it, vi } from 'vitest';
import {
  WALLET_PAY_CUSTOMER_STATEMENTS as customerSql,
  WALLET_PAY_WORKER_STATEMENTS as workerSql,
} from './wallet-pay-statements';
import {
  createWalletPayCustomerStore,
  createWalletPayWorkerStore,
} from './wallet-pay-store';

vi.mock('server-only', () => ({}));

const OP = '5b0f2a40-1c1d-4e6b-9a51-2f3c4d5e6f70';
const INTEGRATION = '8e3a5c62-4f4f-4a8e-9d73-5b6c7d8e9fa1';
const scope = {
  merchantId: '1a2b3c4d-0000-4000-8000-000000000001',
  customerId: '1a2b3c4d-0000-4000-8000-000000000002',
  userId: '1a2b3c4d-0000-4000-8000-000000000003',
  integrationId: INTEGRATION,
  businessId: 'business-1',
  environment: 'staging' as const,
};
const rows = (result: unknown) => ({ rows: [{ result }] });

describe('createWalletPayCustomerStore', () => {
  it('issues with the server-priced request under the customer scope', async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) =>
        rows({
          status: 'issued',
          operationId: OP,
          amountKobo: 100000,
          expiresAt: 'x',
        })
    );
    const store = createWalletPayCustomerStore({ scope, execute });
    await expect(
      store.issue({
        purpose: 'imei_check',
        purchaseRef: 'lookup-1',
        amountKobo: 100000,
      })
    ).resolves.toMatchObject({ status: 'issued', operationId: OP });
    expect(execute).toHaveBeenCalledWith(customerSql.issue, [
      JSON.stringify(scope),
      JSON.stringify({
        purpose: 'imei_check',
        purchaseRef: 'lookup-1',
        amountKobo: 100000,
      }),
    ]);
  });

  it('refuses a client-shaped issue request before any SQL', async () => {
    const execute = vi.fn();
    const store = createWalletPayCustomerStore({ scope, execute });
    await expect(
      store.issue({ purpose: 'checkout', purchaseRef: 'x', amountKobo: 1 })
    ).rejects.toThrow();
    await expect(
      store.issue({ purpose: 'vtu', purchaseRef: 'x', amountKobo: 1, extra: 1 })
    ).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });

  it('reserves with the PIN proof and parses every answer', async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) =>
        rows({ status: 'pin_refused', reason: 'mismatch' })
    );
    const store = createWalletPayCustomerStore({ scope, execute });
    await expect(store.reserve(OP, 'a'.repeat(64))).resolves.toEqual({
      status: 'pin_refused',
      reason: 'mismatch',
    });
    expect(execute).toHaveBeenCalledWith(customerSql.reserve, [
      JSON.stringify(scope),
      JSON.stringify({ operationId: OP }),
      'a'.repeat(64),
    ]);
  });

  it('sends an empty proof as the missing proof (the database refuses it)', async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) =>
        rows({ status: 'pin_refused', reason: 'missing' })
    );
    const store = createWalletPayCustomerStore({ scope, execute });
    await store.reserve(OP, '');
    expect(execute.mock.calls[0]?.[1][2]).toBe('');
  });

  it('throws on an unexpected database answer', async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) =>
        rows({ status: 'claimed' })
    );
    const store = createWalletPayCustomerStore({ scope, execute });
    await expect(store.reserve(OP, '')).rejects.toThrow();
  });

  it('manages transitions with a fixed action list', async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) => rows(true)
    );
    const store = createWalletPayCustomerStore({ scope, execute });
    await expect(store.manage(OP, 'dispatch')).resolves.toBe(true);
    expect(execute).toHaveBeenCalledWith(customerSql.manage, [
      JSON.stringify(scope),
      OP,
      'dispatch',
    ]);
  });
});

describe('createWalletPayWorkerStore', () => {
  it('binds every call to the configured integration and environment', async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) =>
        rows({
          status: 'claimed',
          purpose: 'vtu',
          purchaseRef: 'vtu-1',
          amountKobo: 5000,
          claimToken: '7d2e4f60-1111-4111-8111-111111111111',
        })
    );
    const store = createWalletPayWorkerStore({
      integrationId: INTEGRATION,
      environment: 'staging',
      execute,
    });
    await expect(store.claim(OP)).resolves.toMatchObject({ status: 'claimed' });
    expect(execute).toHaveBeenCalledWith(workerSql.claim, [
      INTEGRATION,
      'staging',
      OP,
    ]);
  });

  it('finishes with only fulfilled or failed', async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) =>
        rows('refund_owed')
    );
    const store = createWalletPayWorkerStore({
      integrationId: INTEGRATION,
      environment: 'staging',
      execute,
    });
    const token = '7d2e4f60-1111-4111-8111-111111111111';
    await expect(store.finish(OP, 'failed', token)).resolves.toBe(
      'refund_owed'
    );
    expect(execute).toHaveBeenCalledWith(workerSql.finish, [
      INTEGRATION,
      'staging',
      OP,
      'failed',
      token,
    ]);
    await expect(
      store.finish(OP, 'refunded' as 'failed', token)
    ).rejects.toThrow();
    await expect(store.finish(OP, 'failed', 'not-a-token')).rejects.toThrow();
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it('releases a stale, never-sent reservation through the worker statement', async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) => rows(true)
    );
    const store = createWalletPayWorkerStore({
      integrationId: INTEGRATION,
      environment: 'staging',
      execute,
    });
    await expect(store.releaseStale(OP)).resolves.toBe(true);
    expect(execute).toHaveBeenCalledWith(workerSql.releaseStale, [
      INTEGRATION,
      'staging',
      OP,
    ]);
  });
  it('asks whether a claimed IMEI payment was already delivered', async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) => rows(false)
    );
    const store = createWalletPayWorkerStore({
      integrationId: INTEGRATION,
      environment: 'staging',
      execute,
    });
    await expect(store.isImeiDelivered(OP)).resolves.toBe(false);
    expect(execute).toHaveBeenCalledWith(workerSql.imeiDelivered, [
      INTEGRATION,
      'staging',
      OP,
    ]);
  });
  it('opens a failed Petrock check refund under the lease, with no lease as empty', async () => {
    const LEASE = '66666666-6666-4666-8666-666666666666';
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) =>
        rows({ status: 'refund_owed', operationId: OP })
    );
    const store = createWalletPayWorkerStore({
      integrationId: INTEGRATION,
      environment: 'staging',
      execute,
    });
    await expect(store.failPetrockImei(OP, LEASE)).resolves.toEqual({
      status: 'refund_owed',
      operationId: OP,
    });
    expect(execute).toHaveBeenLastCalledWith(workerSql.failPetrockImei, [
      INTEGRATION,
      'staging',
      OP,
      LEASE,
    ]);
    execute.mockResolvedValueOnce(rows({ status: 'none' }));
    await expect(store.failPetrockImei(OP, null)).resolves.toEqual({
      status: 'none',
    });
    expect(execute).toHaveBeenLastCalledWith(workerSql.failPetrockImei, [
      INTEGRATION,
      'staging',
      OP,
      '',
    ]);
    // An answer outside the contract is refused, never trusted.
    execute.mockResolvedValueOnce(rows({ status: 'refund_owed' }));
    await expect(store.failPetrockImei(OP, null)).rejects.toThrow();
    await expect(store.failPetrockImei(OP, 'not-a-uuid')).rejects.toThrow();
  });
  it("asks whether a claimed payment's Petrock order is still in flight", async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) => rows(true)
    );
    const store = createWalletPayWorkerStore({
      integrationId: INTEGRATION,
      environment: 'staging',
      execute,
    });
    await expect(store.isPetrockInFlight(OP)).resolves.toBe(true);
    expect(execute).toHaveBeenCalledWith(workerSql.petrockInFlight, [
      INTEGRATION,
      'staging',
      OP,
    ]);
  });
  it('asks the database how a claimed VTU payment ended', async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) =>
        rows('processing')
    );
    const store = createWalletPayWorkerStore({
      integrationId: INTEGRATION,
      environment: 'staging',
      execute,
    });
    await expect(store.vtuDeliveryState(OP)).resolves.toBe('processing');
    expect(execute).toHaveBeenCalledWith(workerSql.vtuDeliveryState, [
      INTEGRATION,
      'staging',
      OP,
    ]);
  });
  it('rejects an unknown VTU delivery answer', async () => {
    const store = createWalletPayWorkerStore({
      integrationId: INTEGRATION,
      environment: 'staging',
      execute: vi.fn(async () => rows('vended')),
    });
    await expect(store.vtuDeliveryState(OP)).rejects.toThrow();
  });
  it('reads this customer payment for one purchase', async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) =>
        rows({ operationId: OP, state: 'issued' })
    );
    const store = createWalletPayCustomerStore({ scope, execute });
    await expect(
      store.readForPurchase('imei_check', 'lookup-1')
    ).resolves.toEqual({
      operationId: OP,
      state: 'issued',
    });
    expect(execute).toHaveBeenCalledWith(customerSql.forPurchase, [
      JSON.stringify(scope),
      JSON.stringify({ purpose: 'imei_check', purchaseRef: 'lookup-1' }),
    ]);
  });
  it('asks whether a wallet payment was ever issued for one purchase', async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) => rows(true)
    );
    const store = createWalletPayCustomerStore({ scope, execute });
    await expect(store.wasAttempted('imei_check', 'lookup-1')).resolves.toBe(
      true
    );
    expect(execute).toHaveBeenCalledWith(customerSql.attempted, [
      JSON.stringify(scope),
      JSON.stringify({ purpose: 'imei_check', purchaseRef: 'lookup-1' }),
    ]);
  });
  it('closes an unpaid VTU purchase by its transaction id', async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) => rows(true)
    );
    const store = createWalletPayCustomerStore({ scope, execute });
    await expect(
      store.closeUnpaidVtu('33333333-3333-4333-8333-333333333333')
    ).resolves.toBe(true);
    expect(execute).toHaveBeenCalledWith(customerSql.closeUnpaidVtu, [
      JSON.stringify(scope),
      JSON.stringify({ transactionId: '33333333-3333-4333-8333-333333333333' }),
    ]);
    await expect(store.closeUnpaidVtu('not-a-uuid')).rejects.toThrow();
  });
  it('sends a cancel with the one operation it releases', async () => {
    const execute = vi.fn(
      async (_statement: string, _parameters: readonly string[]) => rows(true)
    );
    const store = createWalletPayCustomerStore({ scope, execute });
    await store.closeUnpaidVtu(
      '33333333-3333-4333-8333-333333333333',
      '44444444-4444-4444-8444-444444444444'
    );
    expect(execute).toHaveBeenCalledWith(customerSql.closeUnpaidVtu, [
      JSON.stringify(scope),
      JSON.stringify({
        transactionId: '33333333-3333-4333-8333-333333333333',
        cancelIssued: true,
        operationId: '44444444-4444-4444-8444-444444444444',
      }),
    ]);
  });
  it('refuses an attempted answer that is not a boolean', async () => {
    const store = createWalletPayCustomerStore({
      scope,
      execute: vi.fn(async () => rows('yes')),
    });
    await expect(store.wasAttempted('vtu', 'tx-1')).rejects.toThrow();
  });
});
