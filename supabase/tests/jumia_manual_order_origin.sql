-- Run after replay. The synthetic copy needs no tenant fixtures.
BEGIN;
CREATE TEMPORARY TABLE cache (LIKE public.jumia_orders INCLUDING DEFAULTS);
CREATE UNIQUE INDEX cache_order_key ON cache (jumia_order_id);
INSERT INTO cache (merchant_id,jumia_order_id,jumia_shop_id,status,notification_sent)
VALUES ('00000000-0000-0000-0000-000000000001','old','shop','initial',true);
INSERT INTO cache (merchant_id,jumia_order_id,jumia_shop_id,status,manual_origin)
SELECT '00000000-0000-0000-0000-000000000001'::uuid,id,'shop','manual',true
FROM (VALUES ('old'),('new')) orders(id)
ON CONFLICT (jumia_order_id) DO NOTHING;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM cache WHERE jumia_order_id='old' AND NOT manual_origin AND notification_sent)
    OR NOT EXISTS (SELECT FROM cache WHERE jumia_order_id='new' AND manual_origin AND NOT notification_sent)
  THEN RAISE EXCEPTION 'manual order insert changed notification history'; END IF;
END $$;
ROLLBACK;
