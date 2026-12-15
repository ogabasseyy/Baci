-- Bound shared-cart checkouts must keep each line 1:1 with
-- commerce_cart_lines (same cart_line_id and quantity) during binding
-- verification, then split multi-unit assured items into quantity = 1 rows
-- before inserting order_items so each insured device gets its own policy row.
DO $repair$
DECLARE
  definition text;
  anchor text := $anchor$  IF NOT v_items_derived THEN
    v_items := p_args -> 'p_items';
  END IF;$anchor$;
  insertion text := $insertion$

  -- Split assured multi-unit bound cart lines into quantity = 1 units after binding verification.
  IF jsonb_typeof(v_items) = 'array' AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v_items) AS elem
    WHERE coalesce((elem ->> 'has_assurance')::boolean, false)
      AND (elem ->> 'quantity') ~ '^[0-9]+$'
      AND (elem ->> 'quantity')::integer > 1
  ) THEN
    SELECT coalesce(
      jsonb_agg(
        CASE
          WHEN coalesce((src.elem ->> 'has_assurance')::boolean, false)
            AND (src.elem ->> 'quantity') ~ '^[0-9]+$'
            AND (src.elem ->> 'quantity')::integer > 1
          THEN
            (CASE WHEN u.unit_idx = 1 THEN src.elem ELSE src.elem - '__baci_line_ordinal' END)
            || jsonb_build_object(
              'quantity', 1,
              'assurance_fee', CASE
                WHEN u.unit_idx < (src.elem ->> 'quantity')::integer
                THEN trunc(
                  greatest(coalesce((src.elem ->> 'assurance_fee')::numeric, 0), 0)
                  / (src.elem ->> 'quantity')::integer,
                  2
                )
                ELSE greatest(
                  round(
                    greatest(coalesce((src.elem ->> 'assurance_fee')::numeric, 0), 0)
                    - trunc(
                      greatest(coalesce((src.elem ->> 'assurance_fee')::numeric, 0), 0)
                      / (src.elem ->> 'quantity')::integer,
                      2
                    ) * ((src.elem ->> 'quantity')::integer - 1),
                    2
                  ),
                  0
                )
              END
            )
            || CASE
              WHEN src.elem ? 'value' AND src.elem ? 'price'
              THEN jsonb_build_object('value', src.elem -> 'price')
              ELSE '{}'::jsonb
            END
          ELSE src.elem
        END
        ORDER BY src.ord, u.unit_idx
      ),
      '[]'::jsonb
    )
    INTO v_items
    FROM jsonb_array_elements(v_items) WITH ORDINALITY AS src(elem, ord)
    CROSS JOIN LATERAL generate_series(
      1,
      CASE
        WHEN coalesce((src.elem ->> 'has_assurance')::boolean, false)
          AND (src.elem ->> 'quantity') ~ '^[0-9]+$'
          AND (src.elem ->> 'quantity')::integer > 1
        THEN (src.elem ->> 'quantity')::integer
        ELSE 1
      END
    ) AS u(unit_idx);
  END IF;$insertion$;
BEGIN
  definition := pg_catalog.pg_get_functiondef(
    'public.create_storefront_order_with_cart_binding(text,uuid,integer,jsonb)'::regprocedure
  );
  IF position('-- Split assured multi-unit bound cart lines' IN definition) > 0 THEN
    RETURN;
  END IF;
  IF (length(definition) - length(replace(definition, anchor, ''))) / length(anchor) <> 1 THEN
    RAISE EXCEPTION 'split assured bound cart items source mismatch';
  END IF;
  definition := replace(definition, anchor, anchor || insertion);
  EXECUTE definition;
END $repair$;
