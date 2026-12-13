import 'server-only';
import { z } from 'zod';
import { formatJumiaOrderTimestamp } from './order-sync-mappers';
import { awaitJumiaOrderCommit } from './web-order-commit-call';
import type { ExecuteJumiaOrderSql } from './web-order-durable-ports';
import type { runJumiaWebOrderSync } from './web-order-sync';
import { isJumiaOrderUuid } from './web-order-sync-selection';

type Ports = Pick<
  Parameters<typeof runJumiaWebOrderSync>[1],
  'recordNativeOrderReadPressure' | 'finish_jumia_order_scheduler_cursor'
>;
const upper = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
  .refine((value) => {
    const ms = Date.parse(value);
    return Number.isFinite(ms) && formatJumiaOrderTimestamp(ms) === value;
  });
const finishRequest = z.strictObject({
  p_lease_id: z.custom<string>(isJumiaOrderUuid),
  p_last_sync_at: upper,
});

export function createJumiaOrderWindowControlPorts(
  execute: ExecuteJumiaOrderSql
): Ports {
  return {
    async recordNativeOrderReadPressure(leaseId, signal) {
      if (signal.aborted || !isJumiaOrderUuid(leaseId)) return false;
      try {
        return (
          (await awaitJumiaOrderCommit(
            execute,
            'record_native_order_read_pressure',
            Object.freeze({ p_lease: leaseId }),
            signal
          )) === true
        );
      } catch {
        return false;
      }
    },
    async finish_jumia_order_scheduler_cursor(input, signal) {
      if (signal.aborted) return false;
      try {
        const parsed = finishRequest.safeParse(input);
        if (
          !parsed.success ||
          Date.parse(parsed.data.p_last_sync_at) > Date.now()
        )
          return false;
        return (
          (await awaitJumiaOrderCommit(
            execute,
            'finish_work_window',
            Object.freeze({
              p_lease: parsed.data.p_lease_id,
              p_upper: parsed.data.p_last_sync_at,
            }),
            signal
          )) === true
        );
      } catch {
        return false;
      }
    },
  };
}
