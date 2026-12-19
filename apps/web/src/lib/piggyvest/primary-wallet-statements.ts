export const PRIMARY_WALLET_STATEMENTS = {
  commissionAdmin:
    'SELECT piggyvest_primary.commission_admin($1::jsonb,$2::jsonb) AS result',
  commissionDestination:
    'SELECT piggyvest_primary.commission_destination($1::jsonb,$2::jsonb) AS result',
  bankRefund:
    'SELECT piggyvest_primary.bank_refund($1::jsonb,$2::jsonb) AS result',
  refundAccount:
    'SELECT piggyvest_primary.refund_account($1::jsonb,$2::jsonb) AS result',
  refundEvent: 'SELECT piggyvest_primary.refund_event($1::jsonb) AS result',
  // Read-only: whether any durable onboarding intent exists for the scope.
  presence: 'SELECT piggyvest_primary.has_onboarding($1::jsonb) AS result',
  read: 'SELECT piggyvest_primary.read_onboarding($1::jsonb) AS result',
  claim:
    'SELECT piggyvest_primary.claim_onboarding($1::jsonb, $2::text) AS result',
  // Lookup-gated: only after PiggyVest listed no customer (20261116152303).
  refreshUnknown:
    'SELECT piggyvest_primary.refresh_unknown_onboarding($1::jsonb, $2::text) AS result',
  record:
    'SELECT piggyvest_primary.record_onboarding($1::jsonb, $2::uuid, $3::uuid, $4::text, $5::text) AS result',
  uncertain:
    'SELECT piggyvest_primary.record_onboarding($1::jsonb, $2::uuid, $3::uuid, NULL::text, NULL::text) AS result',
  reject:
    'SELECT piggyvest_primary.record_onboarding_rejection($1::jsonb, $2::uuid, $3::uuid) AS result',
  release:
    'SELECT piggyvest_primary.release_onboarding_intent($1::jsonb, $2::uuid, $3::uuid) AS result',
  // A created wallet whose interest routing is not proven yet: ids kept,
  // never usable, re-read read-only until resolved (20261031230000).
  routingPending:
    'SELECT piggyvest_primary.record_onboarding_routing_pending($1::jsonb, $2::uuid, $3::uuid, $4::text, $5::text, $6::text) AS result',
  readRouting:
    'SELECT piggyvest_primary.read_onboarding_routing($1::jsonb) AS result',
  resolveRouting:
    'SELECT piggyvest_primary.resolve_onboarding_routing($1::jsonb, $2::jsonb, $3::boolean, $4::text) AS result',
  // A created wallet kept only for review: rejected with its ids in one
  // claim-fenced write, never routing pending (20261031230000). Routing-only
  // contradictions can carry their narrower review reason atomically.
  review:
    'SELECT piggyvest_primary.record_onboarding_review($1::jsonb, $2::uuid, $3::uuid, $4::text, $5::text, $6::text) AS result',
  ownershipHold:
    'SELECT piggyvest_primary.record_onboarding_ownership_hold($1::jsonb, $2::uuid, $3::uuid) AS result',
  readReview:
    'SELECT piggyvest_primary.read_onboarding_review($1::jsonb) AS result',
  // One customer's onboarding rollout cohort membership, read through the
  // same scope fence as onboarding (P4 capability gate).
  readRolloutCohort:
    'SELECT piggyvest_primary.read_rollout_cohort_membership($1::jsonb) AS result',
} as const;
