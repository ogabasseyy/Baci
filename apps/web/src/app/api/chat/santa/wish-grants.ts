import 'server-only';
import { exactSantaMinorUnits } from '@baci/shared/lib';
import {
  SANTA_MAX_OFFERS,
  type SantaWishOffer,
} from '@baci/shared/lib/santa-wish-offer';
import { z } from 'zod';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { createAgenticScopedSupabaseClient } from '@/lib/agentic/scoped-supabase';
import type { ChatSantaOffer } from '@/schemas/chat-santa-offer';

const issuedGrants = z
  .array(
    z.object({
      productId: z.uuid(),
      santaOfferId: z.uuid(),
      expiresAt: z.iso.datetime({ offset: true }),
    })
  )
  .max(SANTA_MAX_OFFERS);

function clientFor({ merchantId, merchantSlug }: AgenticChatTenant) {
  return createAgenticScopedSupabaseClient({ merchantId, merchantSlug });
}

/** Only called with catalog-verified, deduplicated offers, never request data. */
export async function issueSantaWishOffers(
  tenant: AgenticChatTenant,
  offers: ChatSantaOffer[]
): Promise<SantaWishOffer[]> {
  const inputs = offers.map((offer) => {
    const catalogUnitPriceMinor = exactSantaMinorUnits(offer.catalogPrice);
    const grantedUnitPriceMinor = exactSantaMinorUnits(offer.grantedPrice);
    if (
      catalogUnitPriceMinor === null ||
      grantedUnitPriceMinor === null ||
      grantedUnitPriceMinor > catalogUnitPriceMinor ||
      offer.currency !== tenant.currencyCode
    ) {
      throw new Error('Invalid Santa offer terms');
    }
    return {
      productId: offer.productId,
      currency: offer.currency,
      catalogUnitPriceMinor,
      grantedUnitPriceMinor,
    };
  });
  const { data, error } = await clientFor(tenant).rpc(
    'issue_santa_wish_offers',
    { p_offers: inputs }
  );
  const grants = issuedGrants.safeParse(data);
  if (
    error ||
    !grants.success ||
    grants.data.length !== offers.length ||
    new Set(grants.data.map((grant) => grant.santaOfferId)).size !==
      offers.length
  ) {
    throw new Error('Santa could not reserve the verified offer');
  }
  return offers.map((offer, index) => {
    const grant = grants.data[index];
    if (!grant || grant.productId !== offer.productId)
      throw new Error('Santa grant mismatch');
    return {
      ...offer,
      santaOfferId: grant.santaOfferId,
      expiresAt: new Date(grant.expiresAt).toISOString(),
    };
  });
}

/** The local-cart path has no canonical write. Check the grant at product lookup too. */
export async function validateSantaWishOffer(
  tenant: AgenticChatTenant,
  input: {
    productId: string;
    santaOfferId: string;
    catalogPrice: number;
    grantedPrice: number;
  }
): Promise<boolean> {
  const catalog = exactSantaMinorUnits(input.catalogPrice);
  const granted = exactSantaMinorUnits(input.grantedPrice);
  if (catalog === null || granted === null || granted > catalog) return false;
  const { data, error } = await clientFor(tenant).rpc(
    'validate_santa_wish_offer',
    {
      p_offer_id: input.santaOfferId,
      p_product_id: input.productId,
      p_currency: tenant.currencyCode,
      p_catalog_unit_price_minor: catalog,
      p_granted_unit_price_minor: granted,
    }
  );
  if (error) throw new Error('Santa grant check unavailable');
  return data === true;
}
