import 'server-only';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { createImeiAccessClient } from '@/lib/imei-access';
import { beginPiggyvestPetrockSubmissionWithReplay } from '@/lib/imei-providers/petrock/replay-petrock-wallet-begin';
import { resolvePrimaryWalletIdentity } from '@/lib/piggyvest/primary-wallet-identity';
import {
  readWalletPayRecoveryRuntime,
  readWalletPayRuntime,
} from '@/lib/piggyvest/wallet-pay-runtime';
import {
  checkWalletPayment,
  payFromWallet,
  refundWalletPayment,
  walletPayDelivery,
} from '@/lib/piggyvest/wallet-pay-service';
import {
  getImeiHashSalt,
  imeiProviderConfiguration,
} from '../imei-provider-configuration';
import { submitPetrockLookup } from '../petrock-submission-flow';
import { prepareImeiProvider } from '../prepare-imei-provider';
import type { ImeiLookupRow } from '../route-helpers';
import { deliverPaidImeiLookup } from './deliver-paid-imei-lookup';
import type { PayImeiWalletPaymentDeps } from './pay-imei-wallet-payment';

type PreparedPetrock = Extract<
  Awaited<ReturnType<typeof prepareImeiProvider>>,
  { binding: unknown }
>;

/** Live wiring for the IMEI wallet-pay route (tests inject their own). */
export function createPayImeiWalletPaymentDeps(auth: {
  supabase: SupabaseClient;
  user: User;
  /** This request's origin: Petrock's result callback URL is built on it. */
  origin: string;
}): PayImeiWalletPaymentDeps {
  const access = (identity: { merchantId: string; customerId: string }) =>
    createImeiAccessClient({
      customerId: identity.customerId,
      merchantId: identity.merchantId,
      supabase: auth.supabase,
      userId: auth.user.id,
    });
  return {
    readRuntime: readWalletPayRuntime,
    readRecoveryRuntime: readWalletPayRecoveryRuntime,
    resolveIdentity: (runtime) =>
      resolvePrimaryWalletIdentity({
        supabase: auth.supabase,
        user: auth.user,
        merchantId: runtime.merchantId,
        forOnboarding: false,
      }),
    hashSalt: getImeiHashSalt,
    readLookup: async (identity, lookupId) => {
      const { data, error } = await access(identity).readStatus(lookupId);
      if (error) throw new Error('IMEI lookup read failed');
      return (data as ImeiLookupRow | null) ?? null;
    },
    check: (input) => checkWalletPayment(input),
    pay: (input) => payFromWallet(input),
    deliver: async ({
      runtime,
      identity,
      lookup,
      operationId,
      normalizedImei,
      payment,
    }) => {
      const supabaseAdmin = access(identity);
      const delivery = walletPayDelivery(runtime);
      return await deliverPaidImeiLookup(
        { lookup, operationId, normalizedImei, supabaseAdmin, payment },
        {
          claim: delivery.claim,
          finish: delivery.finish,
          refund: (paymentId) => refundWalletPayment({ runtime, paymentId }),
          readStatus: async (lookupId) => {
            const { data, error } = await supabaseAdmin.readStatus(lookupId);
            if (error) throw new Error('IMEI lookup read failed');
            return (data as { status?: string } | null)?.status ?? null;
          },
          // The provider the start priced (recorded on the lookup): Petrock
          // only when that client could wait for it. Older lookups run Sickw.
          prepare: (row) =>
            prepareImeiProvider({
              access: supabaseAdmin,
              configuration: imeiProviderConfiguration,
              clientSupportsAsync: row.provider === 'petrock',
              deviceCategory: row.device_category ?? undefined,
              requestedTier: row.tier,
            }) as never,
          submitPetrock: async ({
            claimToken,
            lookup: row,
            prepared,
            normalizedImei,
          }) => {
            const ready = prepared as unknown as PreparedPetrock;
            if (!ready.encryptionKey)
              throw new Error('IMEI identifier encryption is unavailable');
            return await submitPetrockLookup({
              amount: Number(row.amount_ngn),
              // No store-credit debit: the PiggyVest payment is confirmed
              // and this delivery holds its claim (recorded under its token).
              // A lost answer is replayed (same reference) so a committed
              // begin still places the order.
              begin: (start) =>
                beginPiggyvestPetrockSubmissionWithReplay({
                  ...start,
                  claimToken,
                }),
              binding: ready.binding,
              checksIncluded: ready.serviceTier.checksIncluded,
              customerId: row.customer_id,
              deviceCategory: row.device_category ?? undefined,
              encryptionKey: ready.encryptionKey,
              identifier: normalizedImei,
              lookupId: row.id,
              merchantId: row.merchant_id,
              origin: auth.origin,
              provider: ready.provider,
              supabaseAdmin,
              tierName: ready.serviceTier.name,
            });
          },
        }
      );
    },
  };
}
