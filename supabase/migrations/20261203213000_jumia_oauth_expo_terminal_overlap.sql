-- Carry an exact historical OAuth negative without claiming delivery or issuing a new send.
BEGIN;

CREATE TABLE jumia_order_private.native_oauth_order_expo_carry (
  LIKE jumia_order_private.native_oauth_order_carry INCLUDING CONSTRAINTS INCLUDING INDEXES,
  FOREIGN KEY (lease_id) REFERENCES jumia_order_private.lease(id),
  FOREIGN KEY (origin_lease_id) REFERENCES jumia_order_private.lease(id),
  FOREIGN KEY (window_id,order_id) REFERENCES jumia_order_private.work_member(window_id,order_id),
  FOREIGN KEY (origin_window_id,order_id) REFERENCES jumia_order_private.native_oauth_order_effect(window_id,order_id),
  FOREIGN KEY (attempt_id) REFERENCES jumia_order_private.native_oauth_notification_attempt(attempt_id),
  FOREIGN KEY (attempt_id) REFERENCES jumia_order_private.expo_no_reachable_devices(attempt_id)
);
ALTER TABLE jumia_order_private.native_oauth_order_expo_carry ENABLE ROW LEVEL SECURITY;
CREATE POLICY native_oauth_order_expo_carry_owner_only ON jumia_order_private.native_oauth_order_expo_carry
  AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE TRIGGER keep_native_oauth_order_expo_carry BEFORE UPDATE OR DELETE ON jumia_order_private.native_oauth_order_expo_carry
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER keep_all_native_oauth_order_expo_carry BEFORE TRUNCATE ON jumia_order_private.native_oauth_order_expo_carry
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_order_private.guard_native_coverage();

CREATE VIEW jumia_order_private.native_oauth_order_carry_proofs WITH (security_invoker=true) AS
  SELECT k.*,false AS expo_negative FROM jumia_order_private.native_oauth_order_carry k
  UNION ALL
  SELECT k.*,true AS expo_negative FROM jumia_order_private.native_oauth_order_expo_carry k;

-- A crossed or doubled proof cannot choose whichever arm happens to read first.
CREATE FUNCTION jumia_order_private.lock_native_oauth_order_carry_proof(p_window uuid,p_order text)
RETURNS SETOF jumia_order_private.native_oauth_order_carry_proofs
LANGUAGE sql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
  WITH delivered AS MATERIALIZED (
    SELECT k.*,false AS expo_negative FROM jumia_order_private.native_oauth_order_carry k
      WHERE k.window_id=p_window AND k.order_id=p_order COLLATE "C" FOR SHARE OF k NOWAIT
  ), negative AS MATERIALIZED (
    SELECT k.*,true AS expo_negative FROM jumia_order_private.native_oauth_order_expo_carry k
      WHERE k.window_id=p_window AND k.order_id=p_order COLLATE "C" FOR SHARE OF k NOWAIT
  ), proofs AS MATERIALIZED (
    SELECT * FROM delivered
    UNION ALL
    SELECT * FROM negative
  ) SELECT p.* FROM proofs p WHERE (SELECT count(*) FROM proofs)=1
$$;

-- Keep the previous all-delivery row representation and immutable receipt hash.
-- Negative proofs are type-tagged and sealed in a distinct hash domain, even in mixed windows.
CREATE OR REPLACE FUNCTION jumia_order_private.lock_native_oauth_finish_carry_rows(p_window uuid,p_lease uuid)
RETURNS jsonb LANGUAGE sql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
  SELECT coalesce(jsonb_agg(rows.proof ORDER BY rows.window_id,rows.order_id COLLATE "C"),'[]'::jsonb)
  FROM (
    SELECT * FROM (
      SELECT k.window_id,k.order_id,to_jsonb(k) AS proof FROM (
        SELECT d.* FROM jumia_order_private.native_oauth_order_carry d WHERE d.window_id=p_window OR d.lease_id=p_lease
        ORDER BY d.window_id,d.order_id COLLATE "C" LIMIT 1001 FOR SHARE OF d NOWAIT) k
      UNION ALL
      SELECT k.window_id,k.order_id,to_jsonb(k)||'{"proofKind":"expo-no-reachable-devices"}'::jsonb FROM (
        SELECT d.* FROM jumia_order_private.native_oauth_order_expo_carry d WHERE d.window_id=p_window OR d.lease_id=p_lease
        ORDER BY d.window_id,d.order_id COLLATE "C" LIMIT 1001 FOR SHARE OF d NOWAIT) k
    ) proofs ORDER BY window_id,order_id COLLATE "C" LIMIT 1001
  ) rows
$$;
CREATE OR REPLACE FUNCTION jumia_order_private.native_oauth_order_finish_carry_hash(p_terminal bytea,p_rows jsonb)
RETURNS bytea LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT sha256(convert_to(jsonb_build_array(CASE WHEN p_rows @> '[{"proofKind":"expo-no-reachable-devices"}]'::jsonb
    THEN 'jumia-native-oauth-order-terminal-expo-carry/v1' ELSE 'jumia-native-oauth-order-terminal-carry/v1' END,
    encode(p_terminal,'hex'),p_rows)::text,'UTF8'))
$$;
-- A finished generation authenticates the whole carry set, not just the
-- member requested by its successor. Empty sets must have no supplement.
CREATE FUNCTION jumia_order_private.lock_native_oauth_carry_predecessor_receipt(p_window uuid,p_lease uuid,p_terminal bytea)
RETURNS boolean LANGUAGE sql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
  WITH proofs AS MATERIALIZED (
    SELECT jumia_order_private.lock_native_oauth_finish_carry_rows(p_window,p_lease) AS rows
  ), receipt AS MATERIALIZED (
    SELECT t.evidence_sha256 FROM jumia_order_private.native_oauth_order_terminal_carry t
      WHERE t.lease_id=p_lease FOR SHARE OF t NOWAIT
  )
  SELECT CASE WHEN jsonb_array_length(p.rows)=0 THEN NOT EXISTS(SELECT FROM receipt)
    WHEN jsonb_array_length(p.rows)<=1000 THEN EXISTS(SELECT FROM receipt r
      WHERE r.evidence_sha256=jumia_order_private.native_oauth_order_finish_carry_hash(p_terminal,p.rows))
    ELSE false END FROM proofs p
$$;

-- Historical only: no active-lease resend authority and no current registration lookup.
CREATE FUNCTION jumia_order_private.lock_native_oauth_expo_origin_rejection(p_attempt uuid,p_lease uuid,p_attempted timestamptz)
RETURNS timestamptz LANGUAGE sql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
  SELECT n.rejected_at FROM jumia_order_private.expo_notification_frame f
    JOIN jumia_order_private.expo_no_reachable_devices n USING(attempt_id)
  WHERE f.attempt_id=p_attempt AND f.lease_id=p_lease AND f.bound_at>=p_attempted AND n.rejected_at>=f.bound_at
  FOR SHARE OF f,n NOWAIT
$$;

-- Clone the existing exact 32-hop authority/origin traversal, changing only the
-- private carrier shape and terminal-outcome proof. Keep the old delivery-only
-- finder intact. Every anchor is mandatory and unique or migration aborts.
DO $origin$
DECLARE source text:=pg_get_functiondef('jumia_order_private.find_native_oauth_order_carry_origin(uuid,text)'::regprocedure);
  edit record;
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    ('find_native_oauth_order_carry_origin(', 'find_native_oauth_order_carry_proof_origin('),
    ('attempt_id uuid)', 'attempt_id uuid, expo_negative boolean)'),
    ('carrier jumia_order_private.native_oauth_order_carry; delivered timestamptz;',
     'carrier jumia_order_private.native_oauth_order_carry_proofs; delivered timestamptz; ancestor_hash bytea;'),
    ('PERFORM FROM jumia_order_private.native_oauth_order_terminal t',
     'SELECT t.evidence_sha256 INTO ancestor_hash FROM jumia_order_private.native_oauth_order_terminal t'),
    ($check$IF NOT FOUND THEN RETURN; END IF;

    SELECT m.* INTO old_member$check$,
     $whole$IF NOT FOUND OR jumia_order_private.lock_native_oauth_carry_predecessor_receipt(w.id,prior.id,ancestor_hash)
      IS NOT TRUE THEN RETURN; END IF;

    SELECT m.* INTO old_member$whole$),
    ('OR EXISTS(SELECT FROM jumia_order_private.native_oauth_order_carry k WHERE k.window_id=w.id AND k.order_id=old_member.order_id)',
     'OR EXISTS(SELECT FROM jumia_order_private.native_oauth_order_carry_proofs k WHERE k.window_id=w.id AND k.order_id=old_member.order_id)'),
    ($from$SELECT k.* INTO carrier FROM jumia_order_private.native_oauth_order_carry k WHERE k.window_id=w.id
        AND k.order_id=old_member.order_id AND k.lease_id=prior.id AND k.country_code=old_member.country_code
        AND k.carried_at>=prior.opened_at AND k.carried_at<=w.finished_at FOR SHARE NOWAIT$from$,
     $locked$SELECT k.* INTO carrier FROM jumia_order_private.lock_native_oauth_order_carry_proof(w.id,old_member.order_id) k
        WHERE k.lease_id=prior.id AND k.country_code=old_member.country_code
          AND k.carried_at>=prior.opened_at AND k.carried_at<=w.finished_at$locked$),
    ('carrier.cache_id,carrier.attempt_id,carrier.input_sha256);',
     'carrier.cache_id,carrier.attempt_id,carrier.input_sha256,carrier.expo_negative);'),
    ('IF NOT FOUND OR delivered<a.attempted_at OR delivered>=a.attempt_expires_at OR delivered>w.finished_at THEN RETURN; END IF;',
     $kind$expo_negative:=NOT FOUND;
  IF expo_negative THEN
    delivered:=jumia_order_private.lock_native_oauth_expo_origin_rejection(a.attempt_id,origin.lease_id,a.attempted_at);
  ELSIF EXISTS(SELECT FROM jumia_order_private.expo_notification_frame f WHERE f.attempt_id=a.attempt_id) THEN RETURN;
  END IF;
  IF delivered IS NULL OR delivered<a.attempted_at OR delivered>=a.attempt_expires_at OR delivered>w.finished_at THEN RETURN; END IF;$kind$),
    ('origin.canonical_id,origin.cache_id,a.attempt_id,origin.input_sha256) THEN RETURN; END IF;',
     'origin.canonical_id,origin.cache_id,a.attempt_id,origin.input_sha256,expo_negative) THEN RETURN; END IF;')
  ) changes(anchor,replacement) LOOP
    IF cardinality(string_to_array(source,edit.anchor))<>2 THEN RAISE EXCEPTION 'unexpected exact OAuth origin definition: %',edit.anchor; END IF;
    source:=replace(source,edit.anchor,edit.replacement);
  END LOOP;
  EXECUTE source;
END $origin$;

-- Preserve the fixed owner-private entry points and their original guards.
-- Only the persisted, independently verified proof kind selects the write.
DO $wire$
DECLARE edit record; source text;
  carry_insert constant text:=$ins$INSERT INTO jumia_order_private.native_oauth_order_carry(window_id,order_id,lease_id,origin_window_id,origin_lease_id,
    canonical_id,cache_id,attempt_id,country_code,member_stamp,input_sha256,carried_at)
    VALUES(l.work_window_id,e.order_id,l.id,e.window_id,e.lease_id,e.canonical_id,e.cache_id,proof.attempt_id,
      e.country_code,proof.current_stamp,e.input_sha256,sampled)
    ON CONFLICT (window_id,order_id) DO NOTHING;$ins$;
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    ('jumia_order_private.native_oauth_manifest_has_effects(jumia_order_private.lease,jsonb)'::regprocedure,
     'jumia_order_private.native_oauth_order_carry k', 'jumia_order_private.native_oauth_order_carry_proofs k'),
    ('jumia_order_private.native_oauth_order_has_crossed_effects(jumia_order_private.lease)'::regprocedure,
     'jumia_order_private.native_oauth_order_carry k', 'jumia_order_private.native_oauth_order_carry_proofs k'),
    ('jumia_order_private.native_oauth_order_has_crossed_effects(jumia_order_private.lease)'::regprocedure,
     'OR e.order_id IS NOT NULL))', $double$OR e.order_id IS NOT NULL OR EXISTS(
          SELECT FROM jumia_order_private.native_oauth_order_carry_proofs other
          WHERE other.window_id=k.window_id AND other.order_id=k.order_id AND other.expo_negative<>k.expo_negative)))$double$),
    ('jumia_order_private.read_back_native_oauth_order_manifest(jsonb)'::regprocedure,
     'jumia_order_private.native_oauth_order_carry k', 'jumia_order_private.native_oauth_order_carry_proofs k'),
    ('jumia_order_private.read_back_native_oauth_order_manifest(jsonb)'::regprocedure,
     'jumia_order_private.find_native_oauth_order_carry_origin(', 'jumia_order_private.find_native_oauth_order_carry_proof_origin('),
    ('jumia_order_private.lock_native_oauth_order_carried_completion(uuid,text)'::regprocedure,
     'jumia_order_private.find_native_oauth_order_carry_origin(', 'jumia_order_private.find_native_oauth_order_carry_proof_origin('),
    ('jumia_order_private.lock_native_oauth_order_carried_completion(uuid,text)'::regprocedure,
     'PERFORM FROM jumia_order_private.native_oauth_order_carry k WHERE k.window_id=l.work_window_id AND k.order_id=e.order_id',
     'PERFORM FROM jumia_order_private.lock_native_oauth_order_carry_proof(l.work_window_id,e.order_id) k WHERE k.expo_negative=proof.expo_negative'),
    ('jumia_order_private.lock_native_oauth_order_carried_completion(uuid,text)'::regprocedure,
     'k.carried_at<=clock_timestamp() FOR SHARE NOWAIT;', 'k.carried_at<=clock_timestamp();'),
    ('jumia_order_private.record_native_oauth_order_carried_completion(uuid,text,text,jsonb,jsonb,jsonb,jsonb)'::regprocedure,
     'jumia_order_private.find_native_oauth_order_carry_origin(', 'jumia_order_private.find_native_oauth_order_carry_proof_origin('),
    ('jumia_order_private.record_native_oauth_order_carried_completion(uuid,text,text,jsonb,jsonb,jsonb,jsonb)'::regprocedure,
     carry_insert, 'IF proof.expo_negative THEN '||replace(carry_insert,'native_oauth_order_carry(','native_oauth_order_expo_carry(')
       ||' ELSE '||carry_insert||' END IF;'),
    ('jumia_order_private.finish_native_oauth_order_window(uuid,timestamptz)'::regprocedure,
     'jumia_order_private.native_oauth_order_carry k', 'jumia_order_private.native_oauth_order_carry_proofs k')
  ) changes(target,anchor,replacement) LOOP
    source:=pg_get_functiondef(edit.target);
    IF cardinality(string_to_array(source,edit.anchor))<>2 THEN RAISE EXCEPTION 'unexpected OAuth carry contract in %: %',edit.target,edit.anchor; END IF;
    EXECUTE replace(source,edit.anchor,edit.replacement);
  END LOOP;
END $wire$;

REVOKE ALL ON TABLE jumia_order_private.native_oauth_order_expo_carry,jumia_order_private.native_oauth_order_carry_proofs
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
REVOKE ALL ON FUNCTION jumia_order_private.lock_native_oauth_order_carry_proof(uuid,text),
  jumia_order_private.lock_native_oauth_carry_predecessor_receipt(uuid,uuid,bytea),
  jumia_order_private.lock_native_oauth_expo_origin_rejection(uuid,uuid,timestamptz),
  jumia_order_private.find_native_oauth_order_carry_proof_origin(uuid,text)
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMIT;
