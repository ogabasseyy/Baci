import 'server-only';
import { z } from 'zod';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { isChatOxygenMerchantAvailable } from '@/lib/payments/oxygen/chat-availability';
import { createPublicClient } from '@/lib/supabase/public';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';

const responseSchema = z.strictObject({
  version: z.number().int().positive(),
  location: z.string(),
  actions: z.array(z.enum(['device_savings', 'instalments'])).max(2),
});
const snapshot = z.object({
  resolution_status: z.literal('found'),
  merchant_data: z.object({
    id: z.string(),
    slug: z.string(),
    is_published: z.literal(true),
  }),
  feature_settings: z.object({
    customer_device_savings_enabled: z.boolean().nullish(),
    oxygen_enabled: z.boolean().nullish(),
  }),
});
const unavailable =
  'I can’t confirm a payment plan for this store right now. You can check the available options in your account or at checkout.';
const copy = {
  device_savings:
    'With Savings Wallet, you set money aside and buy the device once you reach your target. You can start by signing in, opening Wallet and choosing a device savings goal. Review the terms before funding it.\nhttps://ogabassey.com/wallet',
  instalments:
    'Pay Small Small lets eligible shoppers apply to pay in instalments. Choose the exact device options, add it to your cart and look for Pay Small Small at checkout. Check the deposit, fees and total repayment before applying. Approval isn’t guaranteed. Delivery timing depends on the offer.',
};

export async function merchantJourney(
  tenant: Pick<
    AgenticChatTenant,
    'merchantId' | 'merchantSlug' | 'currencyCode' | 'agenticCheckoutEnabled'
  >,
  goal: NonNullable<ShoppingPlan['journey']>,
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
    const immediate =
      'If you need the phone now without borrowing, you can pay in full or tell me your budget so I can find a cheaper option.';
    if (declined && situation === 'need_now') return immediate;
    const checkCredit =
      !declined &&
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
    const row = snapshot.parse(data[0]);
    if (
      row.merchant_data.id !== tenant.merchantId ||
      row.merchant_data.slug !== tenant.merchantSlug
    )
      return unavailable;
    const enabled = {
      device_savings:
        row.feature_settings.customer_device_savings_enabled === true &&
        situation !== 'instalments' &&
        situation !== 'need_now',
      instalments:
        creditAvailable && row.feature_settings.oxygen_enabled === true,
    };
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
          situation,
          enabled,
          credit_declined: declined,
        }),
      }
    );
    if (!response.ok || signal.aborted) return unavailable;
    const result = responseSchema.parse(await response.json());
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
