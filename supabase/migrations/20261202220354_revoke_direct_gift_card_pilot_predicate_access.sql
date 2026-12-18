-- Keep the Vault-backed predicate private to the definer functions that use it.
REVOKE ALL ON FUNCTION private.is_gift_card_petrock_pilot_order(uuid, uuid, text, bigint)
  FROM PUBLIC, anon, authenticated, service_role, gift_card_petrock_worker;
