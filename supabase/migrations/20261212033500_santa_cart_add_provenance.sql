-- Recovery can only act on a line admitted by this principal's original add.
-- Keep provenance separate from the public cart row and its realtime updates.
-- No grant/bearer token is stored here or returned by the snapshot.
CREATE TABLE IF NOT EXISTS private.santa_cart_add_sources (
  line_id uuid PRIMARY KEY REFERENCES public.commerce_cart_lines(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL,
  cart_id uuid NOT NULL,
  principal_id text NOT NULL,
  operation_id text NOT NULL CHECK (length(operation_id) BETWEEN 1 AND 128)
);
ALTER TABLE private.santa_cart_add_sources ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS santa_cart_sources_no_direct_access ON private.santa_cart_add_sources;
CREATE POLICY santa_cart_sources_no_direct_access ON private.santa_cart_add_sources
  AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
REVOKE ALL ON private.santa_cart_add_sources FROM PUBLIC, anon, authenticated, service_role, commerce_cart_shopper;

-- Record the authenticated RPC operation before assembling its versioned
-- receipt. This is only the add/insert branch. A replace which preserves the
-- stored line preserves its source; insertions from create, replace, migration
-- and handoff get no source. Deleting a line also deletes its ownership.
DO $migration$
DECLARE
  definition text := pg_catalog.pg_get_functiondef(
    'public.commerce_cart_mutate_authorized_impl(uuid,text,integer,jsonb)'::regprocedure
  );
  anchor constant text := $old$END, v_is_santa_offer
      );
    END IF;
    v_changed := true;

  ELSIF v_type = 'set_quantity' THEN$old$;
  replacement constant text := $new$END, v_is_santa_offer
      ) RETURNING id INTO v_line_id;
      IF v_is_santa_offer THEN
        INSERT INTO private.santa_cart_add_sources(line_id, merchant_id, cart_id, principal_id, operation_id)
        VALUES (v_line_id, v_merchant, p_cart_id, v_principal, p_operation_id);
      END IF;
    END IF;
    v_changed := true;

  ELSIF v_type = 'set_quantity' THEN$new$;
BEGIN
  IF position(replacement IN definition) > 0 THEN RETURN; END IF;
  IF length(definition) - length(replace(definition, anchor, '')) <> length(anchor) THEN
    RAISE EXCEPTION 'Santa cart add provenance writer source mismatch';
  END IF;
  EXECUTE replace(definition, anchor, replacement);
END;
$migration$;

-- Operation IDs are only unique within a merchant, cart and principal. Server
-- snapshots for other principals must omit the marker even on a shared cart.
DO $migration$
DECLARE
  definition text := pg_catalog.pg_get_functiondef(
    'public.commerce_cart_assemble_state(uuid,uuid)'::regprocedure
  );
  anchor constant text := $old$'manageStock', coalesce(p.manage_stock, true)
      ) AS line$old$;
  replacement constant text := $new$'manageStock', coalesce(p.manage_stock, true)
      ) || CASE WHEN l.is_santa_offer THEN coalesce((
        SELECT jsonb_build_object('santaOperationId', src.operation_id)
        FROM private.santa_cart_add_sources src
        WHERE src.line_id = l.id AND src.merchant_id = p_merchant_id AND src.cart_id = p_cart_id
          AND auth.jwt()->>'role' = 'commerce_cart_shopper'
          AND auth.jwt()->>'cart_scope' = 'session'
          AND auth.jwt()->>'cart_merchant_id' = p_merchant_id::text
          AND auth.jwt()->>'cart_id' = p_cart_id::text
          AND auth.jwt()->>'cart_principal_id' = src.principal_id
      ), '{}'::jsonb) ELSE '{}'::jsonb END AS line$new$;
BEGIN
  IF position(replacement IN definition) > 0 THEN RETURN; END IF;
  IF length(definition) - length(replace(definition, anchor, '')) <> length(anchor) THEN
    RAISE EXCEPTION 'Santa cart add provenance snapshot source mismatch';
  END IF;
  EXECUTE replace(definition, anchor, replacement);
END;
$migration$;
