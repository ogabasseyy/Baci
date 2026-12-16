import 'server-only';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { isChatOxygenMerchantAvailable } from '@/lib/payments/oxygen/chat-availability';
import { createPublicClient } from '@/lib/supabase/public';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { merchantJourneyResponse } from '@/schemas/merchant-journey-response';
import { merchantJourneySnapshot } from '@/schemas/merchant-journey-snapshot';

const unavailable =
  'I can’t confirm a payment plan for this store right now. You can check the available options in your account or at checkout.';
const copy = {
  device_savings:
    'With Savings Wallet, you set money aside and buy the device once you reach your target. The web Wallet doesn’t create savings goals. In the Ogabassey app, sign in and open Wallet. If Start Savings is available, select it and review the terms before funding. If you don’t see it, contact the store at https://ogabassey.com/contact',
  instalments:
    'Pay Small Small lets eligible shoppers apply to pay in instalments. Choose the exact device options, add it to your cart and look for Pay Small Small at checkout. Check the deposit, fees and total repayment before applying. Approval isn’t guaranteed. Delivery timing depends on the offer.',
};

export async function merchantJourney(
  tenant: Pick<
    AgenticChatTenant,
    'merchantId' | 'merchantSlug' | 'currencyCode' | 'agenticCheckoutEnabled'
  >,
  goal: NonNullable<ShoppingState['journey']>,
  parent: AbortSignal
) {
  const token = process.env.OGABASSEY_VPS_CHAT_TOKEN;
  if (
    tenant.merchantSlug !== 'ogabassey' ||
    tenant.currencyCode !== 'NGN' ||
    process.env.OGABASSEY_VPS_CHAT_ENABLED !== 'true' ||
    !token ||
    token.length < 32 ||
    parent.aborted
  )
    return unavailable;
  const signal = AbortSignal.any([parent, AbortSignal.timeout(2800)]);
  try {
    const client = createPublicClient({
      clientInfo: 'baci-journey',
      signal,
      timeoutMs: 1600,
    });
    const { situation } = goal;
    const declined = goal.creditDeclined || situation === 'no_credit';
    const avoidOffers = declined || goal.savingsPreferred === true;
    const compare = situation === 'compare_methods';
    const immediate =
      'If you need the phone now without borrowing, you can pay in full or tell me your budget so I can find a cheaper option.';
    if (avoidOffers && situation === 'need_now') return immediate;
    // Public checkout availability is a fact, independent of permission to
    // recommend credit. Never ask the journey service for a declined offer.
    const factsOnly =
      situation === 'credit_information' ||
      (avoidOffers && situation === 'instalments');
    const checkCredit =
      (factsOnly || compare || !avoidOffers) &&
      situation !== 'save_first' &&
      tenant.agenticCheckoutEnabled === true;
    const [{ data, error }, creditAvailable] = await Promise.all([
      client.rpc('resolve_storefront_public_snapshot_v2', {
        p_identifier: tenant.merchantSlug,
      }),
      checkCredit
        ? isChatOxygenMerchantAvailable(client, tenant.merchantId).catch(
            () => false
          )
        : false,
    ]);
    if (error || !Array.isArray(data) || data.length !== 1) return unavailable;
    const row = merchantJourneySnapshot.parse(data[0]);
    if (
      row.merchant_data.id !== tenant.merchantId ||
      row.merchant_data.slug !== tenant.merchantSlug
    )
      return unavailable;
    const canFinance =
      creditAvailable && row.feature_settings.oxygen_enabled === true;
    const creditFacts =
      'Pay Small Small is available for eligible purchases. It involves borrowing, and approval and delivery today aren’t guaranteed.';
    if (factsOnly)
      return canFinance && !signal.aborted
        ? 'Yes, ' +
            creditFacts +
            (declined ? ' I’ll keep your preference to avoid credit.' : '')
        : unavailable;
    const enabled = {
      device_savings:
        row.feature_settings.customer_device_savings_enabled === true &&
        situation !== 'instalments' &&
        situation !== 'need_now',
      instalments: canFinance && !avoidOffers,
    };
    // A comparison needs verified facts, even if neither action is appropriate.
    if (compare && avoidOffers) {
      if (signal.aborted || (!enabled.device_savings && !canFinance))
        return unavailable;
      const savingsFacts = enabled.device_savings
        ? 'With Savings Wallet, you set money aside and buy when you reach your target, without borrowing.'
        : 'I can’t confirm a store savings plan. You can still set money aside yourself and buy when you have the full amount.';
      return [
        savingsFacts,
        canFinance
          ? creditFacts
          : 'I can’t confirm instalments for this store right now.',
      ].join('\n\n');
    }
    if (!enabled.device_savings && !enabled.instalments) return unavailable;
    const response = await fetch(
      'https://api.ekaette.site/api/v1/journeys/baci',
      {
        method: 'POST',
        cache: 'no-store',
        redirect: 'error',
        signal,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          location: tenant.merchantId,
          situation: compare ? 'compare_plans' : situation,
          enabled,
          credit_declined: declined,
        }),
      }
    );
    if (!response.ok || signal.aborted) return unavailable;
    const result = merchantJourneyResponse.parse(await response.json());
    if (result.location !== tenant.merchantId) return unavailable;
    const actions = [...new Set(result.actions)].filter(
      (action) => enabled[action]
    );
    if (!actions.length) return unavailable;
    const guidance = actions.map((action) => copy[action]).join('\n\n');
    if (declined) return [guidance, immediate].join('\n\n');
    if (actions.length === 2)
      return [
        'If you can wait, saving avoids borrowing. If you need the device sooner, compare the full cost of instalments.',
        guidance,
      ].join('\n\n');
    return guidance;
  } catch {
    return unavailable;
  }
}
