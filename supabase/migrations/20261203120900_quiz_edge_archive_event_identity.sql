BEGIN;

-- Expose only the immutable event identity needed to validate all signed room
-- seals over the existing restricted reconciliation RPC.
DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'private.quiz_edge_reconciliation_snapshot_v2(uuid)'::regprocedure
  );
  anchor text := '''archivePublicationVersion'', receipts.publication_version,';
  identity_fields text := $fields$
'archiveMerchantId', e.merchant_id,
    'archiveMode', e.mode,
    $fields$;
BEGIN
  IF strpos(definition, anchor) = 0 OR
    strpos(substring(definition FROM strpos(definition, anchor) + length(anchor)), anchor) > 0 THEN
    RAISE EXCEPTION 'unexpected edge archive reconciliation snapshot';
  END IF;
  EXECUTE replace(definition, anchor, identity_fields || anchor);
END;
$migration$;

COMMIT;
