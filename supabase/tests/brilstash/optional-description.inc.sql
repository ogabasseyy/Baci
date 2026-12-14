-- Reviewed sections may be withheld, but an absent approval is never enough.
DO $$
DECLARE
  merchant uuid := '20000000-0000-4000-8000-000000000001';
  src jsonb := '[{"externalId":"one","name":"Phone","kind":"product","slug":"phone","condition":"new","approvedFacts":{"specifications":"128GB","boxContents":null,"warranty":null}}]';
  items jsonb := '[{"external_id":"one","title":"Phone","category":"Phones","product_url":"https://shop.example.invalid/products/phone","price_naira":250000,"stock_quantity":100,"images":[{"url":"https://media.example.invalid/photo.jpg"}]}]';
  described jsonb := jsonb_set(items,'{0,description}','"Condition: New. Specifications: 128GB."');
BEGIN
  IF NOT private.brilstash_payload_has_wire_shape(items)
    OR private.brilstash_payload_has_wire_shape(jsonb_set(items,'{0,description}','null'))
    OR NOT private.brilstash_candidate_display_is_authoritative(merchant, described, src)
    OR private.brilstash_candidate_display_is_authoritative(merchant, items, src)
    OR private.brilstash_candidate_display_is_authoritative(merchant, items, src #- '{0,approvedFacts}')
  THEN RAISE EXCEPTION 'optional description lost approval binding'; END IF;
  src := jsonb_set(src,'{0,approvedFacts,specifications}','null');
  IF NOT private.brilstash_candidate_display_is_authoritative(merchant, items, src)
    OR private.brilstash_candidate_display_is_authoritative(merchant, described, src)
  THEN RAISE EXCEPTION 'unapproved copy accepted or explicit omission rejected'; END IF;
END $$;
