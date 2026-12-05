# Quiz events KV rollout

The coordinator owns the schedule and serializes mirror writes for each merchant ID and slug. Keep a single writer for each key throughout rollout. Use distinct KV namespaces for staging and production. Start with an empty namespace for this writer, including when replacing a namespace previously populated by the Worker-side writer.

Use the default local `wrangler dev` with the checked-in configuration. The separate preview KV namespace does not isolate R2 or queues. Avoid `wrangler dev --remote` and remote bindings with this configuration. For remote testing, select an isolated descriptor with `--config` or a named environment with `--env` and configure its own KV namespace, R2 bucket, and queues. Wrangler does not inherit binding declarations into named environments. [Cloudflare Wrangler environments](https://developers.cloudflare.com/workers/wrangler/environments/) · [Cloudflare local development](https://developers.cloudflare.com/workers/local-development/)

1. The checked-in Wrangler configuration pins a dedicated `QUIZ_EDGE_CONFIG_KV` namespace for `baci-quiz-room-prototype`. Local development uses local KV. For every other deployment, select a separate Wrangler configuration or named environment and explicitly set that deployment’s namespace ID. Do not reuse the prototype namespace. Keep the existing runtime variables with `--keep-vars` and set only the intended rollout variable explicitly. Deploy the coordinator writer to all traffic before setting `QUIZ_EVENTS_KV_MIRROR_ENABLED=true`. Keep `QUIZ_EVENTS_KV_READ_ENABLED`, `QUIZ_PUBLISHED_RANK_READS_ENABLED`, and `QUIZ_EDGE_ADMISSION_ENABLED` unset or false during this mirror-only phase. Schedule reads use the coordinator.
2. Let the regular quiz finalization worker publish fresh schedules through the normal snapshot publisher. Use the publisher's database projection and source revision for any targeted reseed. Keep direct KV writes out of the seeding procedure. Retry a failed publish through the same authenticated `POST /api/quiz/admin/events-snapshot` route. The coordinator retries any missing mirror and uses the latest accepted snapshot for that alias.
3. For each merchant in the rollout inventory, make authenticated Worker list requests by merchant ID and, where configured, current slug. Use the same query parameters for both and record the `X-Baci-Quiz-Snapshot-Version` header. The expected revision should match for both aliases. Query the bound remote namespace using the commands below. Verify that each snapshot belongs to that merchant, has the expected revision, is under five minutes old by `updatedAtMs`, and has equivalent event data and test-event metadata across aliases. Repeat the coordinator and KV reads if an intervening publication changes the expected revision.
4. Enable `QUIZ_EVENTS_KV_READ_ENABLED=true` while keeping mirroring enabled only after the aliases in the rollout inventory pass. Repeat the authenticated ID and slug requests from the regions used by quiz clients and compare both schedules and revision headers. A remote KV lookup alone does not establish visibility in every Worker region. [Cloudflare KV write visibility](https://developers.cloudflare.com/kv/api/write-key-value-pairs/)
5. If KV lookups are missing, stale, or diverge after propagation, unset `QUIZ_EVENTS_KV_READ_ENABLED` to restore coordinator reads and leave mirroring enabled for recovery. Recheck both aliases before enabling KV reads again. After a namespace swap, replay the current fresh revision through the publisher to reseed both aliases.

From the quiz Worker package, inspect the two keys in the namespace selected above. Use the explicit deployment namespace ID as shown. When using `--binding QUIZ_EDGE_CONFIG_KV` instead, include `--preview=false` for the deployment namespace or `--preview=true` for the preview namespace. Skip the second command for merchants without a slug. [Wrangler KV commands](https://developers.cloudflare.com/kv/reference/kv-commands/#kv-key-get)

```sh
pnpm exec wrangler kv key get "events-snapshot:id:${QUIZ_MERCHANT_ID}" \
  --namespace-id "${QUIZ_KV_NAMESPACE_ID}" --remote --text
pnpm exec wrangler kv key get "events-snapshot:slug:${QUIZ_MERCHANT_SLUG}" \
  --namespace-id "${QUIZ_KV_NAMESPACE_ID}" --remote --text
```

While KV reads are enabled, a regional miss, malformed value, or stale snapshot returns 404 until a fresh publication becomes visible there. The mobile storefront treats an unsuccessful edge response as a signal to fetch its authenticated origin schedule. The response code distinguishes a missing key (QUIZ_SNAPSHOT_NOT_FOUND) from a malformed or misbound value (QUIZ_SNAPSHOT_INVALID). A regional miss can therefore increase origin traffic. Before a burst, verify both aliases regionally and monitor origin schedule volume. Roll back via step 5 if misses persist. The Worker itself makes zero coordinator schedule calls on both hits and misses. Disable KV reads during a namespace swap or prolonged propagation delay. ID requests compare the requested ID directly with the ticket. Slug requests first consult that ticket merchant’s canonical ID snapshot and then its matching slug alias. This costs up to two cold KV reads for a valid slug, with each entry cached for two seconds. Once a rename or removal reaches the region’s ID cache, the old slug returns 403 even if its KV key has yet to expire. The five-minute freshness limit also bounds service from an older regional snapshot.

The ID write commits before the slug write. During publication or regional propagation, a slug read can observe different ID and slug revisions. It returns HTTP 503 with QUIZ_SNAPSHOT_REVISION_MISMATCH and Retry-After until the alias revisions agree. Use the revision comparison in step 3 after either publication or retry. Without a bound namespace the flags leave the coordinator as the reader and writer. Persistent read misconfiguration logs at most once every five minutes per isolate, with the count of suppressed repeat warnings since that isolate’s previous emission. Each Worker or Durable Object isolate tracks its own count.

Before enabling reads, compare the namespace IDs reported for the prototype and production Workers in their deployed bindings. Record both IDs and stop the rollout if they match. Named Wrangler environments require their own KV declaration. A KV transport outage returns 503 with the same non-cacheable retry guidance as a regional 404. For writes, only a recognized 429 is retried once. An opaque binding error returns a failed publish so the sweep can revisit it. [Cloudflare KV throttle error example](https://developers.cloudflare.com/kv/api/write-key-value-pairs/#limits-to-kv-writes-to-the-same-key)

Ticket verification and the deleted-customer check run before the schedule lookup. A cold revocation check still reads coordinator control state. If that check cannot confirm revocation state, the Worker refuses the read. Monitor control-state failures separately from schedule-cache misses. A same-key throttle adds a randomized delay of 1.05 to 1.149 seconds per throttled alias to an admin publish, within the publisher’s ten-second timeout. Readers do not wait on this retry.

During seeding a successful publish acknowledges both the coordinator commit and the KV mirror. A failed mirror returns 503 to the publisher. The sweep records the incomplete publication, continues deletion and suppression refreshes for this event and subsequent merchants, and revisits eligible merchants on its next cycle. Monitor QUIZ_SNAPSHOT_MIRROR_FAILED during seeding. Storage expiry is ten minutes for cleanup. Readers enforce a five-minute freshness limit even when the stored key still exists.

Upgrade the coordinator writer before enabling the new publication route. A legacy
writer can confirm a write without returning the canonical snapshot. If its raw
snapshot has expired, publication returns HTTP 503 until the coordinator is
upgraded or a newer canonical schedule arrives. Retrying preserves the original
publication timestamp.

A failed mirror preserves the last regional in-memory entry for that alias until
its original two-second expiry. A successful sibling alias is invalidated
independently. The publisher obtains each slug from the merchant record before
writing the ID coordinator. A newer canonical publication may transfer a slug
to another merchant. A delayed earlier revision cannot reclaim it, and every
list response checks the ticket merchant against the merchant in the snapshot.
