const envPath = 'apps/web/src/env.ts';
const adminPath = 'apps/web/src/lib/supabase/admin.ts';
const proofPath = 'apps/web/src/lib/shipping/shipping-quote-route-proof.ts';
const persistRefreshedPath =
  'apps/web/src/lib/shipping/persist-refreshed-shipping-quote.ts';
const persistAdminPath =
  'apps/web/src/lib/shipping/persist-admin-gigl-quote.ts';
const refreshPath = 'apps/web/src/lib/shipping/refresh-order-shipment-quote.ts';
const refreshWalletPath =
  'apps/web/src/lib/shipping/refresh-wallet-order-shipment-quote.ts';
const bookShipmentPath = 'apps/web/src/lib/shipping/book-order-shipment.ts';
const claimedBookingPath =
  'apps/web/src/lib/shipping/run-claimed-order-wallet-or-checkout-booking.ts';
const bookingEconomicsPath =
  'apps/web/src/lib/shipping/shipping-quote-booking-economics.ts';
const bookingEconomicsClientPath =
  'apps/web/src/lib/shipping/server-shipping-quote-booking-economics-client.ts';
const servicePath = 'apps/web/src/lib/supabase/service.ts';
const resolveBookingPath =
  'apps/web/src/app/api/shipping/book/resolve-booking-quote-for-sender.ts';
const executeDirectPath =
  'apps/web/src/app/api/shipping/book/execute-direct-booking-attempt.ts';
const bookRoutePath = 'apps/web/src/app/api/shipping/book/route.ts';
const adminGiglQuotePath =
  'apps/web/src/app/api/shipping/quotes/admin-order-gigl-quote.ts';
const quotesRoutePath = 'apps/web/src/app/api/shipping/quotes/route.ts';
const orderRoutePath = 'apps/web/src/app/api/orders/[id]/route.ts';
const giglQuoteRoutePath =
  'apps/web/src/app/api/orders/[id]/shipping/gigl-quote/route.ts';

const recoveryPreparePath =
  'apps/web/src/lib/shipping/prepare-checkout-shipping-recovery.ts';
const recoveryRoutePath =
  'apps/web/src/app/api/orders/[id]/shipping/checkout-recovery/route.ts';
const externalWaybillPersistPath =
  'apps/web/src/lib/shipping/persist-external-gigl-waybill.ts';
const externalWaybillRoutePath =
  'apps/web/src/app/api/orders/[id]/shipping/gigl-waybill/route.ts';

const quoteRead = 'apps/web/src/lib/shipping/quote-session-capability.ts';
const storefrontAttest =
  'apps/web/src/lib/shipping/storefront-quote-attestation.ts';
const cachedRead = 'apps/web/src/app/api/shipping/quotes/read-cached-quotes.ts';
const partnerVerifierPath =
  'apps/web/src/app/api/internal/partner-order-reconciliation/route.ts';

export const eventPipelineShippingCredentialPaths = [
  // Fixed read-continuation/provider-attestation signatures; ordinary clients/RLS still enforce access.
  [quoteRead, proofPath, envPath],
  // Partner routes sign fixed actions after deriving merchant and connection
  // from scoped credentials. Only the internal verifier mints an order JWT.
  ['apps/web/src/app/api/partners/v1/quotes/route.ts', proofPath, envPath],
  ['apps/web/src/app/api/partners/v1/orders/route.ts', proofPath, envPath],
  [
    'apps/web/src/app/api/partners/v1/orders/[orderId]/route.ts',
    proofPath,
    envPath,
  ],
  [
    'apps/web/src/app/api/partners/v1/orders/[orderId]/installments/route.ts',
    proofPath,
    envPath,
  ],
  [
    'apps/web/src/app/api/partners/v1/order-submissions/route.ts',
    proofPath,
    envPath,
  ],
  [
    'apps/web/src/app/api/partners/v1/catalog/route.ts',
    'apps/web/src/app/api/partners/v1/partner-profiles.ts',
    'apps/web/src/app/api/partners/v1/catalog/catalog-service.ts',
    'apps/web/src/app/api/partners/v1/catalog/verified-withdrawals.ts',
    proofPath,
    envPath,
  ],
  [
    'apps/web/src/app/api/partners/v1/catalog/route.ts',
    'apps/web/src/app/api/partners/v1/partner-profiles.ts',
    'apps/web/src/app/api/partners/v1/catalog/catalog-snapshot.ts',
    'apps/web/src/app/api/partners/v1/catalog/catalog-service.ts',
    'apps/web/src/app/api/partners/v1/catalog/verified-withdrawals.ts',
    proofPath,
    envPath,
  ],
  [partnerVerifierPath, proofPath, envPath],
  [
    partnerVerifierPath,
    'apps/web/src/lib/checkout/storefront-order-rpc-client.ts',
    'apps/web/src/lib/supabase/scoped-jwt.ts',
    'apps/web/src/lib/agentic/jwt-signing-material.ts',
    envPath,
  ],
  [storefrontAttest, proofPath, envPath],
  [cachedRead, quoteRead, proofPath, envPath],
  [quotesRoutePath, quoteRead, proofPath, envPath],
  [giglQuoteRoutePath, quotesRoutePath, quoteRead, proofPath, envPath],
  // Audited fixed-action recovery boundary: authenticated orders.fulfill +
  // orders.edit route, same paid fee, verified destination, DB
  // snapshot/permission/proof rechecks.
  // No generic route-to-signer path, service client, or sibling route grant.
  [recoveryPreparePath, proofPath, envPath],
  [recoveryRoutePath, recoveryPreparePath, proofPath, envPath],
  // Audited fixed-action external waybill boundary: authenticated
  // orders.fulfill/edit route, GIG account ownership and receiver match
  // checked server-side, DB permission/proof/uniqueness rechecks, no charge.
  [externalWaybillPersistPath, proofPath, envPath],
  [externalWaybillRoutePath, externalWaybillPersistPath, proofPath, envPath],
  [proofPath, envPath],
  [persistRefreshedPath, proofPath, envPath],
  [persistAdminPath, proofPath, envPath],
  [refreshPath, persistRefreshedPath, proofPath, envPath],
  [refreshWalletPath, refreshPath, persistRefreshedPath, proofPath, envPath],
  [bookShipmentPath, refreshPath, persistRefreshedPath, proofPath, envPath],
  [resolveBookingPath, refreshPath, persistRefreshedPath, proofPath, envPath],
  [
    executeDirectPath,
    resolveBookingPath,
    refreshPath,
    persistRefreshedPath,
    proofPath,
    envPath,
  ],
  [
    bookRoutePath,
    executeDirectPath,
    resolveBookingPath,
    refreshPath,
    persistRefreshedPath,
    proofPath,
    envPath,
  ],
  [adminGiglQuotePath, persistAdminPath, proofPath, envPath],
  [quotesRoutePath, adminGiglQuotePath, persistAdminPath, proofPath, envPath],
  [quotesRoutePath, adminPath, envPath],
  [giglQuoteRoutePath, quotesRoutePath, adminPath, envPath],
  [
    giglQuoteRoutePath,
    quotesRoutePath,
    adminGiglQuotePath,
    persistAdminPath,
    proofPath,
    envPath,
  ],
  [
    orderRoutePath,
    bookShipmentPath,
    refreshPath,
    persistRefreshedPath,
    proofPath,
    envPath,
  ],
  [
    claimedBookingPath,
    bookShipmentPath,
    refreshPath,
    persistRefreshedPath,
    proofPath,
    envPath,
  ],
  [
    claimedBookingPath,
    refreshWalletPath,
    refreshPath,
    persistRefreshedPath,
    proofPath,
    envPath,
  ],
  [
    claimedBookingPath,
    bookingEconomicsPath,
    bookingEconomicsClientPath,
    servicePath,
    envPath,
  ],
  [
    bookShipmentPath,
    bookingEconomicsPath,
    bookingEconomicsClientPath,
    servicePath,
    envPath,
  ],
  [
    orderRoutePath,
    claimedBookingPath,
    bookShipmentPath,
    refreshPath,
    persistRefreshedPath,
    proofPath,
    envPath,
  ],
  [
    orderRoutePath,
    claimedBookingPath,
    refreshWalletPath,
    refreshPath,
    persistRefreshedPath,
    proofPath,
    envPath,
  ],
  [
    orderRoutePath,
    claimedBookingPath,
    bookingEconomicsPath,
    bookingEconomicsClientPath,
    servicePath,
    envPath,
  ],
  [
    orderRoutePath,
    bookShipmentPath,
    bookingEconomicsPath,
    bookingEconomicsClientPath,
    servicePath,
    envPath,
  ],
] as const;
