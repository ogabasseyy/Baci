-- The private authorship row doubles as an outbox. A buyer cannot create or
-- modify platform notifications. An internal job forwards each rating once
-- to the existing scheduled notification worker, which applies preferences.
ALTER TABLE private.storefront_rating_authors
  ADD COLUMN IF NOT EXISTS notification_queued_at timestamptz;
CREATE INDEX IF NOT EXISTS storefront_rating_pending_notifications_idx
  ON private.storefront_rating_authors (review_id) WHERE notification_queued_at IS NULL;

CREATE OR REPLACE FUNCTION private.queue_storefront_rating_notifications()
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE entry record;
BEGIN
  FOR entry IN
    SELECT a.review_id, a.merchant_id, m.user_id, r.rating, p.name
    FROM private.storefront_rating_authors a
    JOIN public.product_reviews r ON r.id = a.review_id
      AND r.merchant_id = a.merchant_id AND r.product_id = a.product_id
    JOIN public.merchants m ON m.id = a.merchant_id
    JOIN public.products p ON p.id = a.product_id AND p.merchant_id = a.merchant_id
    WHERE a.notification_queued_at IS NULL AND m.user_id IS NOT NULL
      AND r.status = 'pending' AND r.verified_purchase IS TRUE
    ORDER BY a.review_id LIMIT 20 FOR UPDATE OF a SKIP LOCKED
  LOOP
    INSERT INTO public.notifications (
      title, message, notification_type, priority, target_type, target_merchant_ids,
      channels, action_url, action_label, created_by, is_system, scheduled_for, delivery_state
    ) VALUES (
      'New product rating',
      'A verified buyer left a ' || entry.rating || '-star rating on ' ||
        left(coalesce(entry.name, 'a product'), 100) || '. Review it before publishing.',
      'info', 'normal', 'specific', ARRAY[entry.merchant_id],
      '["in_app","push"]'::jsonb, '/dashboard/reviews', 'Review rating',
      entry.user_id, true, statement_timestamp(), 'pending'
    );
    UPDATE private.storefront_rating_authors SET notification_queued_at = statement_timestamp()
      WHERE review_id = entry.review_id;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION private.queue_storefront_rating_notifications()
  FROM PUBLIC, anon, authenticated, service_role;

DO $$
BEGIN
  IF pg_catalog.to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    PERFORM cron.schedule('queue-storefront-rating-notifications', '*/2 * * * *',
      'SELECT private.queue_storefront_rating_notifications()');
  END IF;
END;
$$;
