import { describe, expect, it, vi } from 'vitest';
import { WALLET_PAY_WORKER_STATEMENTS as workerSql } from './wallet-pay-statements';
import { createWalletPayWorkerStore } from './wallet-pay-store';

vi.mock('server-only', () => ({}));

const OP = '5b0f2a40-1c1d-4e6b-9a51-2f3c4d5e6f70';
const INTEGRATION = '8e3a5c62-4f4f-4a8e-9d73-5b6c7d8e9fa1';
const _scope = {
  merchantId: '1a2b3c4d-0000-4000-8000-000000000001',
  customerId: '1a2b3c4d-0000-4000-8000-000000000002',
  userId: '1a2b3c4d-0000-4000-8000-000000000003',
  integrationId: INTEGRATION,
  businessId: 'business-1',
  environment: 'staging' as const,
};
const rows = (result: unknown) => ({ rows: [{ result }] });

describe('createWalletPayWorkerStore: Petrock IMEI checks', () => {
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
});
