// Exact audited notification delivery chains for Ogabassey Assurance legacy
// notices, expiry reminders, and webhook-driven Activate Protection pushes.
const notifyLegacyRoute =
  'apps/web/src/app/api/dashboard/insurance/notify-legacy/route.ts';
const legacyNotify = 'apps/web/src/services/insurance-legacy-notify.ts';
const remindExpiringRoute =
  'apps/web/src/app/api/dashboard/insurance/remind-expiring/route.ts';
const expiryReminders = 'apps/web/src/services/insurance-expiry-reminders.ts';
const expiryDelivery =
  'apps/web/src/services/insurance-expiry-reminder-delivery.ts';
const mycoverRoute = 'apps/web/src/app/api/webhooks/mycover/route.ts';
const mycoverClaimHandlers =
  'apps/web/src/app/api/webhooks/mycover/webhook-claim-inspection-handlers.ts';
const mycoverPolicyHandlers =
  'apps/web/src/app/api/webhooks/mycover/webhook-policy-handlers.ts';
const mycoverHostedFlows =
  'apps/web/src/app/api/webhooks/mycover/webhook-hosted-flows.ts';
const notifyActivate =
  'apps/web/src/lib/insurance/notify-activate-protection.ts';
const zepto = 'apps/web/src/lib/zeptomail.ts';
const sending = 'apps/web/src/lib/merchant-sending-domain.ts';
const expoPush = 'apps/web/src/lib/expo-push.ts';
const admin = 'apps/web/src/lib/supabase/admin.ts';
const env = 'apps/web/src/env.ts';

export const eventPipelineInsuranceNotificationAdminPaths = [
  [notifyLegacyRoute, legacyNotify, zepto, sending, admin],
  [notifyLegacyRoute, legacyNotify, zepto, admin],
  [legacyNotify, zepto, sending, admin],
  [legacyNotify, zepto, admin],
  [remindExpiringRoute, expiryReminders, expiryDelivery, zepto, sending, admin],
  [remindExpiringRoute, expiryReminders, expiryDelivery, zepto, admin],
  [expiryReminders, expiryDelivery, zepto, sending, admin],
  [expiryReminders, expiryDelivery, zepto, admin],
  [expiryDelivery, zepto, sending, admin],
  [expiryDelivery, zepto, admin],
];

export const eventPipelineInsuranceNotificationCredentialPaths = [
  [notifyLegacyRoute, legacyNotify, expoPush, env],
  [notifyLegacyRoute, legacyNotify, expoPush, admin, env],
  [notifyLegacyRoute, legacyNotify, zepto, env],
  [legacyNotify, expoPush, env],
  [legacyNotify, expoPush, admin, env],
  [legacyNotify, zepto, env],
  [remindExpiringRoute, expiryReminders, expiryDelivery, expoPush, env],
  [remindExpiringRoute, expiryReminders, expiryDelivery, expoPush, admin, env],
  [remindExpiringRoute, expiryReminders, expiryDelivery, zepto, env],
  [expiryReminders, expiryDelivery, expoPush, env],
  [expiryReminders, expiryDelivery, expoPush, admin, env],
  [expiryReminders, expiryDelivery, zepto, env],
  [expiryDelivery, expoPush, env],
  [expiryDelivery, expoPush, admin, env],
  [expiryDelivery, zepto, env],
  [
    mycoverRoute,
    mycoverClaimHandlers,
    mycoverHostedFlows,
    notifyActivate,
    expoPush,
    env,
  ],
  [
    mycoverRoute,
    mycoverClaimHandlers,
    mycoverHostedFlows,
    notifyActivate,
    admin,
    env,
  ],
  [mycoverHostedFlows, notifyActivate, expoPush, env],
  [mycoverHostedFlows, notifyActivate, admin, env],
  [mycoverPolicyHandlers, mycoverHostedFlows, notifyActivate, expoPush, env],
  [mycoverPolicyHandlers, mycoverHostedFlows, notifyActivate, admin, env],
];
