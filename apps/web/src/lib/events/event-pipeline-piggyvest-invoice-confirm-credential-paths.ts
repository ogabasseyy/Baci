// Owner-approved exception "PiggyVest invoice payment confirmation only"
// (docs/agent-guidance/service-role-exceptions.md). The CRON_SECRET-gated
// route is the single privileged step (it is also listed as a service-client
// importer in event-pipeline-database.ts). It reaches the shared payment
// finalizer, whose downstream chains are already pinned for the gateway
// reconciliation cron; they are repeated here for this route only.
const route = 'apps/web/src/app/api/cron/piggyvest-invoice-confirm/route.ts';
const confirm = 'apps/web/src/lib/piggyvest/order-account-confirm.ts';
const finalizer = 'apps/web/src/lib/payments/finalize-order-gateway-payment.ts';
const inventory = 'apps/web/src/lib/payments/confirm-paid-order-inventory.ts';
const inventoryReview =
  'apps/web/src/lib/payments/file-inventory-confirmation-review.ts';
const blockedReview =
  'apps/web/src/lib/payments/file-blocked-order-payment-review.ts';
const cancelled =
  'apps/web/src/lib/payments/handle-payment-for-cancelled-order.ts';
const effects = 'apps/web/src/lib/payments/run-paid-order-side-effects.ts';
const email = 'apps/web/src/lib/payments/paid-order-email-executor.ts';
const zepto = 'apps/web/src/lib/zeptomail.ts';
const sending = 'apps/web/src/lib/merchant-sending-domain.ts';
const notify = 'apps/web/src/lib/payments/notify-paid-order.ts';
const expo = 'apps/web/src/lib/expo-push.ts';
const completion =
  'apps/web/src/lib/payments/resolve-order-gateway-completion.ts';
const storefront = 'apps/web/src/lib/checkout/storefront-order-rpc-client.ts';
const jwt = 'apps/web/src/lib/supabase/scoped-jwt.ts';
const signing = 'apps/web/src/lib/agentic/jwt-signing-material.ts';
const admin = 'apps/web/src/lib/supabase/admin.ts';
const env = 'apps/web/src/env.ts';

// Chains below the confirmation module, shared by the route-rooted chains and
// the module-rooted production-surface chains the repository scan also checks.
const credentialTails = [
  [finalizer, notify, expo, env],
  [finalizer, completion, storefront, jwt, signing, env],
  [finalizer, effects, email, env],
  [finalizer, effects, email, zepto, env],
  [finalizer, inventory, inventoryReview, admin, env],
  [finalizer, blockedReview, cancelled, admin, env],
  [finalizer, effects, email, zepto, sending, admin, env],
  [finalizer, effects, email, zepto, admin, env],
] as const;

const adminTails = [
  [finalizer, inventory, inventoryReview, admin],
  [finalizer, blockedReview, cancelled, admin],
  [finalizer, effects, email, zepto, sending, admin],
  [finalizer, effects, email, zepto, admin],
] as const;

export const eventPipelinePiggyvestInvoiceConfirmCredentialPaths = [
  // The route reads CRON_SECRET through env.ts.
  [route, env],
  ...credentialTails.map((tail) => [route, confirm, ...tail]),
  ...credentialTails.map((tail) => [confirm, ...tail]),
] as const;

export const eventPipelinePiggyvestInvoiceConfirmAdminPaths = [
  ...adminTails.map((tail) => [route, confirm, ...tail]),
  ...adminTails.map((tail) => [confirm, ...tail]),
] as const;
