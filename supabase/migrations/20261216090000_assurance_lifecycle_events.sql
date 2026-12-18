-- Add 'failed' to order_insurance_policies.inspection_status check constraint
-- so rejected/failed MyCover pre-loss inspections are persisted explicitly, and
-- create the deduplicated assurance_lifecycle_events table for end-to-end
-- micro-event tracking and idempotent customer reminders.

ALTER TABLE "public"."order_insurance_policies"
  DROP CONSTRAINT IF EXISTS "order_insurance_policies_inspection_status_check";

ALTER TABLE "public"."order_insurance_policies"
  ADD CONSTRAINT "order_insurance_policies_inspection_status_check"
  CHECK (
    "inspection_status" IS NULL
    OR "inspection_status" IN ('pending', 'completed', 'failed')
  );

CREATE TABLE IF NOT EXISTS "public"."assurance_lifecycle_events" (
  "id" "uuid" PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" "uuid" NOT NULL REFERENCES "public"."merchants"("id") ON DELETE CASCADE,
  "policy_id" "uuid" NULL REFERENCES "public"."order_insurance_policies"("id") ON DELETE CASCADE,
  "order_id" "uuid" NULL REFERENCES "public"."orders"("id") ON DELETE CASCADE,
  "order_item_id" "uuid" NULL REFERENCES "public"."order_items"("id") ON DELETE CASCADE,
  "event_type" "text" NOT NULL CHECK (
    "event_type" IN (
      'activation_reminder_d0',
      'activation_reminder_d2',
      'activation_reminder_d7',
      'activation_reminder_manual',
      'policy_issued_notified',
      'inspection_reminder_d2',
      'inspection_reminder_d5',
      'inspection_reminder_manual',
      'inspection_completed_notified',
      'inspection_failed_notified',
      'claim_status_notified',
      'expiry_reminder_d30',
      'expiry_reminder_d7',
      'expiry_reminder_manual',
      'policy_expired_notified',
      'legacy_linked_notified'
    )
  ),
  "dedupe_key" "text" NOT NULL,
  "channel" "text" NOT NULL DEFAULT 'email' CHECK (
    "channel" IN ('email', 'push', 'email_and_push', 'system')
  ),
  "recipient_email" "text" NULL,
  "status" "text" NOT NULL DEFAULT 'pending' CHECK (
    "status" IN ('pending', 'sent', 'failed', 'exhausted')
  ),
  "metadata" "jsonb" NOT NULL DEFAULT '{}'::"jsonb",
  "created_at" timestamp with time zone NOT NULL DEFAULT pg_catalog.now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT "assurance_lifecycle_events_merchant_dedupe_key"
    UNIQUE ("merchant_id", "dedupe_key")
);

CREATE INDEX IF NOT EXISTS "idx_assurance_lifecycle_events_merchant_created"
  ON "public"."assurance_lifecycle_events" ("merchant_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_assurance_lifecycle_events_policy_created"
  ON "public"."assurance_lifecycle_events" ("policy_id", "created_at" DESC)
  WHERE "policy_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_assurance_lifecycle_events_order_id"
  ON "public"."assurance_lifecycle_events" ("order_id");

CREATE INDEX IF NOT EXISTS "idx_assurance_lifecycle_events_item_created"
  ON "public"."assurance_lifecycle_events" ("order_item_id", "created_at" DESC)
  WHERE "order_item_id" IS NOT NULL;

ALTER TABLE "public"."assurance_lifecycle_events" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff with orders:view can read assurance lifecycle events"
  ON "public"."assurance_lifecycle_events";
DROP POLICY IF EXISTS "Staff with orders:view or orders:edit can read assurance lifecycle events"
  ON "public"."assurance_lifecycle_events";
CREATE POLICY "Staff with orders:view or orders:edit can read assurance lifecycle events"
  ON "public"."assurance_lifecycle_events"
  FOR SELECT
  TO "authenticated"
  USING (
    "public"."check_staff_permission"(
      (SELECT "auth"."uid"()),
      "merchant_id",
      'orders'::"text",
      'view'::"text"
    )
    OR "public"."check_staff_permission"(
      (SELECT "auth"."uid"()),
      "merchant_id",
      'orders'::"text",
      'edit'::"text"
    )
  );

DROP POLICY IF EXISTS "Staff with orders:edit can insert assurance lifecycle events"
  ON "public"."assurance_lifecycle_events";
CREATE POLICY "Staff with orders:edit can insert assurance lifecycle events"
  ON "public"."assurance_lifecycle_events"
  FOR INSERT
  TO "authenticated"
  WITH CHECK (
    "public"."check_staff_permission"(
      (SELECT "auth"."uid"()),
      "merchant_id",
      'orders'::"text",
      'edit'::"text"
    )
  );

DROP POLICY IF EXISTS "Staff with orders:edit can update assurance lifecycle events"
  ON "public"."assurance_lifecycle_events";
CREATE POLICY "Staff with orders:edit can update assurance lifecycle events"
  ON "public"."assurance_lifecycle_events"
  FOR UPDATE
  TO "authenticated"
  USING (
    "public"."check_staff_permission"(
      (SELECT "auth"."uid"()),
      "merchant_id",
      'orders'::"text",
      'edit'::"text"
    )
  )
  WITH CHECK (
    "public"."check_staff_permission"(
      (SELECT "auth"."uid"()),
      "merchant_id",
      'orders'::"text",
      'edit'::"text"
    )
  );

REVOKE ALL ON TABLE "public"."assurance_lifecycle_events" FROM "anon";
GRANT SELECT, INSERT, UPDATE ON TABLE "public"."assurance_lifecycle_events" TO "authenticated";

CREATE OR REPLACE FUNCTION "public"."validate_assurance_lifecycle_event_tenant"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW."policy_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM "public"."order_insurance_policies" p
    WHERE p."id" = NEW."policy_id"
      AND p."merchant_id" = NEW."merchant_id"
  ) THEN
    RAISE EXCEPTION 'policy_id does not belong to merchant_id'
      USING ERRCODE = '42501';
  END IF;

  IF NEW."order_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM "public"."orders" o
    WHERE o."id" = NEW."order_id"
      AND o."merchant_id" = NEW."merchant_id"
  ) THEN
    RAISE EXCEPTION 'order_id does not belong to merchant_id'
      USING ERRCODE = '42501';
  END IF;

  IF NEW."order_item_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM "public"."order_items" oi
    JOIN "public"."orders" o ON o."id" = oi."order_id"
    WHERE oi."id" = NEW."order_item_id"
      AND o."merchant_id" = NEW."merchant_id"
  ) THEN
    RAISE EXCEPTION 'order_item_id does not belong to merchant_id'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION "public"."validate_assurance_lifecycle_event_tenant"() FROM PUBLIC;
DROP TRIGGER IF EXISTS "trg_validate_assurance_lifecycle_event_tenant"
  ON "public"."assurance_lifecycle_events";
CREATE TRIGGER "trg_validate_assurance_lifecycle_event_tenant"
  BEFORE INSERT OR UPDATE OF "merchant_id", "policy_id", "order_id", "order_item_id"
  ON "public"."assurance_lifecycle_events"
  FOR EACH ROW
  EXECUTE FUNCTION "public"."validate_assurance_lifecycle_event_tenant"();
