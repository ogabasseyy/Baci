import 'server-only';

import postgres from 'postgres';
import { getPilotGiftCardOffer } from './get-pilot-gift-card-offer';
import type { GiftCardWorkerDependencies } from './petrock-worker';

import { sealGiftCardReplay } from './voucher-evidence';

export type GiftCardEmailState = 'pending' | 'sent' | 'needs_review';

export function createGiftCardWorkerStore({
  databaseUrl,
  evidenceKey,
  databaseCa,
}: {
  databaseUrl: string;
  evidenceKey: string;
  databaseCa?: string;
}) {
  const sql = postgres(databaseUrl, {
    ssl: databaseCa
      ? { ca: databaseCa, rejectUnauthorized: true }
      : 'verify-full',
    max: 1,
    connect_timeout: 10,
    onnotice: () => undefined,
    connection: databaseCa
      ? undefined
      : {
          role: 'gift_card_petrock_worker',
          statement_timeout: 5000,
        },
  });

  async function withWorkerRole<T>(
    operation: (connection: postgres.ISql) => Promise<T>
  ): Promise<T> {
    if (!databaseCa) return operation(sql);
    // The session pooler does not forward the role supplied at startup.
    const { value } = await sql.begin(async (transaction) => {
      await transaction`set local role gift_card_petrock_worker`;
      await transaction`set local statement_timeout = '5s'`;
      return { value: await operation(transaction) };
    });
    return value;
  }
  const evidenceStore: Pick<
    GiftCardWorkerDependencies,
    'read' | 'recordResult' | 'seal'
  > = {
    async read(id) {
      const [row] = await withWorkerRole(
        (connection) => connection<
          {
            id: string;
            product_id: string;
            amount_kobo: string;
            status: string;
            provider_order_id: string | null;
          }[]
        >`
        select id, product_id, amount_kobo, status, provider_order_id
        from public.read_gift_card_worker_order(${id}::uuid)
      `
      );
      if (!row || !getPilotGiftCardOffer(row.product_id)) return null;
      const amountKobo = Number(row.amount_kobo);
      if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) return null;
      return {
        id: row.id,
        productId: row.product_id,
        amountKobo,
        status: row.status,
        providerOrderId: row.provider_order_id ?? undefined,
      };
    },
    async recordResult(id, providerOrderId, status, sealedReplay) {
      const [row] = await withWorkerRole(
        (connection) => connection<{ ok: boolean }[]>`
        select public.capture_gift_card_petrock_result(${id}::uuid, ${providerOrderId}, ${status}, ${sealedReplay}) as ok
      `
      );
      if (!row?.ok) throw new Error('Fulfillment evidence was not persisted');
    },
    seal(replay, orderId) {
      return sealGiftCardReplay(replay, orderId, evidenceKey);
    },
  };
  return {
    ...evidenceStore,
    sql,
    async claimRefundEmail(id: string) {
      const [row] = await withWorkerRole(
        (connection) => connection<
          { recipient: string; amount_kobo: string }[]
        >`
          select recipient, amount_kobo
          from public.claim_gift_card_refund_email(${id}::uuid)
        `
      );
      return row;
    },
    async finishRefundEmail(id: string, state: GiftCardEmailState) {
      await withWorkerRole(
        (connection) => connection`
          select public.finish_gift_card_refund_email(${id}::uuid, ${state})
        `
      );
    },
    async claimVoucherEmail(id: string) {
      const [row] = await withWorkerRole(
        (connection) => connection<
          { recipient: string; sealed_replay: string }[]
        >`
          select recipient, sealed_replay
          from public.claim_gift_card_voucher_email(${id}::uuid)
        `
      );
      return row;
    },
    async finishVoucherEmail(id: string, state: GiftCardEmailState) {
      await withWorkerRole(
        (connection) => connection`
          select public.finish_gift_card_voucher_email(${id}::uuid, ${state})
        `
      );
    },
    async claimProcessingEmail(id: string) {
      const [row] = await withWorkerRole(
        (connection) => connection<
          { recipient: string; reminder_at: Date; needs_attention: boolean }[]
        >`
          select recipient, reminder_at, needs_attention
          from public.claim_gift_card_processing_email(${id}::uuid)
        `
      );
      return row;
    },
  };
}
