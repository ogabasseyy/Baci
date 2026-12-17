-- Exercise the actual SQL derivation with the same two sibling histories
-- tested at the TS transport seam. No fixtures or caller grants are needed.
DO $witnesses$
DECLARE
  p constant text:='22222222-2222-4222-8222-222222222222';
  v1 constant text:='11111111-1111-4111-8111-111111111111';
  v2 constant text:='33333333-3333-4333-8333-333333333333';
  v3 constant text:='44444444-4444-4444-8444-444444444444';
  digest_a constant text:=encode(sha256(convert_to('A','UTF8')),'hex');
  digest_b constant text:=encode(sha256(convert_to('B','UTF8')),'hex');
  digest_x constant text:=encode(sha256(convert_to('X','UTF8')),'hex');
  w jsonb:='{"scope":{"shopId":"shop","businessClientCode":"NG-RETAIL"},
    "items":[{"itemId":"1","sellerSku":"A","parentSku":"P","variation":"1"},
      {"itemId":"2","sellerSku":"B","parentSku":"P","variation":"2"}],
    "checkpoint":{"stage":"catalog","revision":3,"spent":1,"candidate":null,"tokens":[],
      "seenProductIds":[],"seenVariationIds":[],"witnesses":[],
      "rows":[{"kind":"pending","itemId":"1","sellerSku":"A","feedProductId":null},
        {"kind":"pending","itemId":"2","sellerSku":"B","feedProductId":null}]}}';
  e jsonb; next jsonb; page jsonb; witness jsonb; mode text; base jsonb:=w; match_a jsonb;
  held_first boolean; witness_first boolean; held_page jsonb; witness_b jsonb;
BEGIN
  e:=jsonb_build_object('kind','catalog','nextToken',NULL,'productIds',jsonb_build_array(p));
  page:=e||jsonb_build_object('variationIds',jsonb_build_array(v1),'rows',
    jsonb_build_array(jsonb_build_object('shopId','shop','businessClientCode','NG-RETAIL','countryCode','NG',
      'sellerSku','A','parentSku','P','variation','1','productId',p,'variationId',v1)));
  page:=page||jsonb_build_object('witnesses',jsonb_build_array(
    jsonb_build_object('productId',p,'variationId',v1,'sellerSkuSha256',digest_a)));
  match_a:=page;
  ASSERT jumia_create_private.derive_create_catalog_checkpoint(w,jsonb_set(page,
    '{witnesses,0,sellerSkuSha256}',to_jsonb(digest_x))) IS NULL,
    'an exact match must agree with its census witness';
  next:=jumia_create_private.derive_create_catalog_checkpoint(w,page);
  ASSERT next#>>'{rows,0,kind}'='matched','the first scan is tentative while a sibling is pending';
  w:=jsonb_set(w,'{checkpoint}',next||'{"revision":5,"spent":1}'::jsonb);
  FOREACH mode IN ARRAY ARRAY['different-sku','different-id','same'] LOOP
    witness:=jsonb_build_object('productId',p,'variationId',CASE WHEN mode='different-id' THEN v3 ELSE v1 END,
      'sellerSkuSha256',CASE WHEN mode='different-sku' THEN digest_x ELSE digest_a END);
    page:=e||jsonb_build_object('variationIds',jsonb_build_array(v2,witness->'variationId'),'rows',
      jsonb_build_array(jsonb_build_object('shopId','shop','businessClientCode','NG-RETAIL','countryCode','NG',
        'sellerSku','B','parentSku','P','variation','2','productId',p,'variationId',v2)));
    page:=page||jsonb_build_object('witnesses',jsonb_build_array(
      jsonb_build_object('productId',p,'variationId',v2,'sellerSkuSha256',digest_b),witness));
    next:=jumia_create_private.derive_create_catalog_checkpoint(w,page);
    ASSERT next#>>'{rows,1,kind}'='created','the exact sibling remains independently proven';
    IF mode='same' THEN
      ASSERT next#>>'{rows,0,kind}'='created','an identical cross-sibling observation is consistent';
    ELSE
      ASSERT next#>>'{rows,0,kind}'='unresolved' AND next#>>'{rows,0,reason}'='catalog-conflict',
        'a contradictory cross-sibling observation must hold the prior tentative match';
    END IF;
  END LOOP;

  FOREACH held_first IN ARRAY ARRAY[false,true] LOOP
    FOREACH witness_first IN ARRAY ARRAY[false,true] LOOP
      FOREACH mode IN ARRAY ARRAY['different-sku','different-id','same','duplicate-id'] LOOP
        w:=base;
        IF held_first THEN
          w:=jsonb_set(w,'{items}',jsonb_build_array(w#>'{items,1}',w#>'{items,0}'));
          w:=jsonb_set(w,'{checkpoint,rows}',jsonb_build_array(w#>'{checkpoint,rows,1}',w#>'{checkpoint,rows,0}'));
        ELSE
          next:=jumia_create_private.derive_create_catalog_checkpoint(w,match_a);
          w:=jsonb_set(w,'{checkpoint}',next||'{"revision":5,"spent":1}'::jsonb);
        END IF;
        witness:=jsonb_build_object('productId',p,'variationId',CASE WHEN mode='different-id' THEN v3 ELSE v1 END,
          'sellerSkuSha256',CASE WHEN mode='different-sku' THEN digest_x ELSE digest_a END);
        witness_b:=jsonb_build_object('productId',p,'variationId',CASE WHEN mode='duplicate-id' THEN v1 ELSE v2 END,
          'sellerSkuSha256',digest_b);
        held_page:=jsonb_build_object('kind','catalog-hold','reason','catalog-conflict','shopId','shop',
          'productIds',jsonb_build_array(p),'witnesses',CASE WHEN witness_first THEN jsonb_build_array(witness,witness_b)
          ELSE jsonb_build_array(witness_b,witness) END);
        next:=jumia_create_private.derive_create_catalog_checkpoint(w,held_page);
        ASSERT next IS NOT NULL,'a validated held page can durably retain its bounded factual census';
        ASSERT jumia_create_private.derive_create_catalog_checkpoint(w,held_page||'{"rows":[]}'::jsonb) IS NULL,
          'held evidence cannot carry candidate rows';
        ASSERT jumia_create_private.derive_create_catalog_checkpoint(w,held_page||'{"shopId":"other"}'::jsonb) IS NULL,
          'a wrong-shop census cannot refute an original identity';
        ASSERT jumia_create_private.derive_create_catalog_checkpoint(w,jsonb_set(held_page,'{witnesses,1,variationId}',
          '"invalid"')) IS NULL,'a bad tail invalidates the full census';
        IF held_first THEN
          w:=jsonb_set(w,'{checkpoint}',next||'{"revision":5,"spent":1}'::jsonb);
          next:=jumia_create_private.derive_create_catalog_checkpoint(w,match_a);
        END IF;
        ASSERT (SELECT r->>'kind'='unresolved' FROM jsonb_array_elements(next->'rows') r WHERE r->>'sellerSku'='B'),
          'the ineligible SKU cannot qualify through a held page';
        ASSERT (SELECT r->>'kind'=CASE WHEN mode='same' THEN 'created' ELSE 'unresolved' END
          FROM jsonb_array_elements(next->'rows') r WHERE r->>'sellerSku'='A'),
          'a held page conflicts only with the identity it actually contradicts, independent of row and scan order';
      END LOOP;
    END LOOP;
  END LOOP;
END $witnesses$;
