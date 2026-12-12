-- Dormant owner-only navigation of retained Self Authorization order work.
BEGIN;

CREATE FUNCTION jumia_order_private.read_native_order_work_hint(p_integration uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY INVOKER
SET search_path='' SET timezone='UTC' AS $$
  -- One MVCC snapshot, one server clock sample, no row locks. A hint can
  -- become stale immediately: a fresh separately sealed observation and the
  -- exact effectful selector are still required. A decline is a hold.
  WITH sample AS MATERIALIZED (SELECT clock_timestamp() AS sampled_at)
  SELECT CASE
    WHEN w.id IS NULL THEN
      CASE WHEN anchor.prior_cursor<date_trunc('second',s.sampled_at)
        THEN jsonb_build_object('kind','open','checkpoint',to_char(
          least(date_trunc('second',s.sampled_at),anchor.prior_cursor+interval '1 day'),
          'YYYY-MM-DD"T"HH24:MI:SS"Z"')) END
    WHEN w.overflow_reason IS NOT NULL OR (
      w.manifest_attested AND w.verified_lease_id=l.id AND EXISTS (
        SELECT FROM jumia_order_private.native_order_read_pressure p
        WHERE p.lease_id=l.id AND p.window_id=w.id AND p.expires_at=l.expires_at
          AND p.proved_at BETWEEN l.opened_at AND s.sampled_at
          AND p.member_count=(SELECT count(*) FROM (
            SELECT FROM jumia_order_private.work_member m WHERE m.window_id=w.id LIMIT 1001
          ) bounded)
      )
    ) THEN
      -- The persisted 180000 markers are reducible only if the floor of
      -- the midpoint is strictly inside the whole-second prior/upper span.
      CASE WHEN (w.overflow_reason IS NULL OR w.overflow_reason IN ('manifest_limit','item_budget'))
        AND l.upper_cursor-l.prior_cursor>=interval '2 seconds'
        THEN jsonb_build_object('kind','contract','windowId',w.id,'leaseId',l.id) END
    WHEN l.state='failed' OR (l.state='open' AND s.sampled_at>=l.expires_at) THEN
      jsonb_build_object('kind','renew','windowId',w.id,'leaseId',l.id)
    ELSE NULL
  END
  FROM jumia_order_private.native_checkpoint c
  JOIN jumia_order_private.native_observation_use enrollment ON enrollment.observation_id=c.enrollment_observation_id
    AND enrollment.lease_id IS NULL AND enrollment.prior_completed_lease_id IS NULL
  CROSS JOIN sample s
  CROSS JOIN LATERAL (SELECT coalesce(c.completed_cursor,c.first_floor) AS prior_cursor) anchor
  LEFT JOIN jumia_order_private.work_window w ON w.integration_id=c.integration_id
    AND w.finished_at IS NULL AND w.superseded_by IS NULL
  LEFT JOIN jumia_order_private.lease l ON l.id=w.active_lease_id AND l.work_window_id=w.id AND l.integration_id=w.integration_id
  LEFT JOIN jumia_order_private.native_observation_use used ON used.lease_id=l.id
  LEFT JOIN jumia_order_private.work_window previous ON previous.superseded_by=w.id
  WHERE c.integration_id=p_integration AND c.scope->'integrationId'=to_jsonb(c.integration_id)
    AND c.scope->>'connectionType'='self_authorization' AND c.scope->>'countryCode'='NG'
    AND (c.completed_lease_id IS NULL OR EXISTS (
      SELECT FROM jumia_order_private.lease finished
      JOIN jumia_order_private.native_observation_use finish_use ON finish_use.lease_id=finished.id
      JOIN jumia_order_private.work_window terminal ON terminal.id=finished.work_window_id
        AND terminal.integration_id=c.integration_id AND terminal.active_lease_id=finished.id
        AND terminal.manifest_attested AND terminal.verified_lease_id=finished.id AND terminal.superseded_by IS NULL
        AND terminal.finished_at>=finished.opened_at AND terminal.finished_at<finished.expires_at
        AND terminal.finished_at<=s.sampled_at
      WHERE finished.id=c.completed_lease_id AND finished.integration_id=c.integration_id
        AND finished.state='finished' AND finished.upper_cursor=c.completed_cursor
    ))
    -- Detached/legacy open leases (even expired ones) are not native work and
    -- do not permit issuing a new window or renewing another generation.
    AND NOT EXISTS (
      SELECT FROM jumia_order_private.lease other WHERE other.integration_id=c.integration_id
        AND other.state='open' AND other.id IS DISTINCT FROM l.id
    )
    AND (w.id IS NULL OR (
      used.lease_id IS NOT NULL AND used.prior_completed_lease_id IS NOT DISTINCT FROM c.completed_lease_id
      AND c.scope=jsonb_build_object('merchantId',l.merchant_id,'integrationId',l.integration_id,'shopId',l.shop_id,
        'environment',l.environment,'connectionType','self_authorization','authorizationId',l.authorization_id,
        'grantRevision',l.revision::text,'countryCode',l.country_code,'marketplaceKey',l.marketplace_key)
      AND l.state IN ('open','failed') AND l.opened_at<=s.sampled_at
      AND l.prior_cursor=anchor.prior_cursor AND l.upper_cursor<=anchor.prior_cursor+interval '1 day'
      AND w.lower_cursor=greatest(c.first_floor,anchor.prior_cursor-interval '10 minutes')
      -- A contracted window may itself be renewed, so compare the current
      -- lease of the successor with the actual retired predecessor's bounds
      -- and pinned use, not with the discarded response or the old window ID.
      AND (previous.id IS NULL OR (
        previous.integration_id=w.integration_id AND previous.lower_cursor=w.lower_cursor AND EXISTS (
          SELECT FROM jumia_order_private.lease retired
          JOIN jumia_order_private.native_observation_use retired_use ON retired_use.lease_id=retired.id
          WHERE retired.id=previous.active_lease_id AND retired.work_window_id=previous.id
            AND retired.integration_id=l.integration_id AND retired.state='failed' AND retired.opened_at<=l.opened_at
            AND retired_use.prior_completed_lease_id IS NOT DISTINCT FROM c.completed_lease_id
            AND retired_use.integration_stamp=used.integration_stamp AND retired_use.grant_stamp=used.grant_stamp
            AND retired.prior_cursor=l.prior_cursor AND retired.upper_cursor<=anchor.prior_cursor+interval '1 day'
            AND l.upper_cursor=retired.prior_cursor
              +floor(extract(epoch FROM (retired.upper_cursor-retired.prior_cursor))/2)*interval '1 second'
        )
      ))
    ))
$$;

REVOKE ALL ON FUNCTION jumia_order_private.read_native_order_work_hint(uuid)
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMENT ON FUNCTION jumia_order_private.read_native_order_work_hint(uuid) IS
  'Owner-only advisory selection; NULL holds. Never evidence, dispatch permission, or a substitute for effectful revalidation.';
COMMIT;
