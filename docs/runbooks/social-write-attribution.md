# Investigate a merchant social profile change

Apply the social write attribution migration, deploy the settings API and dashboard, then release the mobile admin change. Older clients can still save and appear as unknown. Verify with an isolated test merchant by changing one profile, repeating the same save, then restoring it. Expect two changed records and three matched responses for three requests.

Use an authorized database console. Substitute the merchant slug and narrow the time window. This query avoids displaying profile values and raw network data.

```sql
SELECT e.occurred_at, e.actor_user_id, e.actor_type, e.source,
       e.database_transaction_id,
       l.changes #>> '{trace,db_role}' AS db_role,
       l.changes #>> '{trace,request_id}' AS request_id,
       l.changes #>> '{trace,reported_client}' AS reported_client,
       l.changes #> '{trace,changed_platforms}' AS platforms,
       l.changes #>> '{trace,session_hash}' AS session_hash
FROM public.audit_events e
LEFT JOIN public.audit_logs l
  ON l.merchant_id = e.merchant_id
 AND l.action = 'merchant_social_media_updated'
 AND l.changes #>> '{trace,transaction_id}' = e.database_transaction_id
WHERE e.merchant_id = (SELECT id FROM public.merchants WHERE slug = 'ogabassey')
  AND e.occurred_at >= now() - interval '30 days'
  AND e.action = 'merchant.identity.update'
  AND 'social_media' = ANY(e.changed_fields)
ORDER BY e.occurred_at DESC
LIMIT 50;
```

- Begin with the identity event. The actor is the authenticated principal. An owner account can be used by a human or automation. A matching session hash links activity within that store. It cannot identify a physical device.
- Search API logs for `merchant.social.save` and the request ID. Match the store, actor and time. The API generates the ID. Direct RPC callers can supply their own headers, so a client label or request ID alone does not prove origin. A transaction can contain several writes. Check the existing restricted before and after records if needed.
- A missing trace can indicate a historical write or a path outside the settings RPC. Check the event source and actor before attributing it. Service credentials can be shared across jobs.
- For a reported failed save, search by merchant ID and time while runtime logs are retained. Check the actor scope, submitted platform names and merge or clear operation. A matched receipt can mean the values were already current. A mismatch means the RPC returned different values. Check the ledger before retrying. A started request with no outcome is inconclusive.
- Reauthentication, MFA, permission and RPC failures appear in runtime logs. Early authentication, CSRF and validation failures, offline edits and cancelled browser timers are outside this trace. A missing log does not prove nobody tried to save.
