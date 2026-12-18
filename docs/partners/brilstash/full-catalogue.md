# Ogabassey expanded feed staging

The pilot contains seven approved listings. Staging runs an isolated preview on a random loopback port. The production reader is disabled by default. A fresh per-run bearer stays in memory. The command never requests a partner import, changes an installation or writes to the database. The staged files are private operator data. Never publish them or commit them to Git.

## Build a candidate

Use a trusted database operator connection on the approved runner with access to the private pilot state and catalogue sources. The SQL runs as a single read-only statement. It returns no usable snapshot if the active installation fails its approval, freshness or live-source checks. Use a protected PostgreSQL service definition and a private directory outside the checkout.

```sh
export PGSERVICE=brilstash_readonly
export BRILSTASH_INSTALLATION_ID='<bound installation UUID>'
export BRILSTASH_STAGE_DIR='/absolute/private/brilstash'
apps/web/src/scripts/stage-brilstash-full.sh --initial
```

The first run is anchored to the approved pilot. For subsequent refreshes, pass the last reviewed digest instead of `--initial`. The scheduler can invoke this same one-shot command daily. No schedule is installed by this change.

```sh
apps/web/src/scripts/stage-brilstash-full.sh "$REVIEWED_DIGEST"
```

The output receipt contains the source time, digest, counts, pages and grouped exclusions. Each successful run writes a new `<digest>.json` with mode 0600. The digest covers the internal rows, partner representation, scope, identities and exclusions. It detects changes and does not establish operator approval. Use the source time for the 26-hour staging lifetime. A baseline can be older for identity comparison. Stop on any disappearance, changed identity or non-price pilot change and review the affected sources. Never reset the baseline automatically. A failure leaves prior files untouched.

## Review and qualification

- Keep the original seven external IDs and reviewed payloads. Match each new source by installation, kind and immutable ID. Inspect its parent, condition, selected attributes, URL, images, description, price and inventory before approval. Product names and selected public attributes supply descriptive text. Unverified warranty and package details stay out.
- Check every entry in `rejected` by source reference. Repair the category, missing verified media, ambiguous selection or unsupported inventory at source and restage. Prices below ₦250,000 are counted separately. An omitted item cannot authorize removal of a previously reviewed listing.
- The dry run requests the fixed feed path with `min_price=250000` and up to 100 items per page. It compares the ordered, complete response and totals on every page against a single snapshot. Every response must carry the same `X-Catalogue-Digest`. The verifier sends only the documented bearer header. An expired snapshot, oversized page or mismatch fails verification.
- Check any fallback media against the selected variant, colour or offer. The operator reads only allowlisted first-party URLs, blocks redirects, bounds bytes and decodes the image. Unmanaged on-demand inventory uses the agreed quantity of 100. A tracked zero never becomes 100.

## Release one reviewed snapshot

1. Apply the reviewed migration and deploy the web change through normal release gates with `BRILSTASH_FULL_DIGEST` absent. Verify the existing seven on the original URL. A client cannot switch the feed by setting a header.
2. Retain the [pilot handoff controls](operator-runbook.md). Record partner readiness. Follow the [vendor guide](https://portal.brilstash.com/vendor/developer). Use the existing bearer, path, `limit=100` and `min_price=250000`. The server pins the immutable digest for all pages. The importer needs no custom request header. If a diagnostic client supplies `X-Catalogue-Digest`, a mismatch fails. Check both total headers and all rows before accepting an import. Discard incomplete or mixed pulls. Never infer removals from a partial pull. Expanded reads allow 120 requests per minute.
3. From `apps/web`, set the private stage directory as above and run the check below. The reference is the recorded readiness identifier. Compare the digest and counts to the independently reviewed receipt. The check uses no database connection.

```sh
pnpm exec tsx src/scripts/release-brilstash-full.ts --check "$REVIEWED_DIGEST" "$READINESS_REFERENCE"
```

4. After approval, pause and drain imports, including retries and queued work. With a protected operator PGSERVICE for the verified database, run the same command with `--apply`. It verifies the entire file again before sending it over stdin. Confirm the release row by installation, file hash and digest. If the command fails, inspect database state before retrying. The migration grants no application role permission to release.
5. Set the production-only server variable `BRILSTASH_FULL_DIGEST` to that exact digest and deploy. With the existing BRILSTASH_FEED_BEARER injected securely, repeat the check command using `--verify-live`. It accepts only the fixed Ogabassey origin and refuses redirects. Keep imports paused until an authenticated read of every page matches the reviewed snapshot on the canonical host. Check the partner dry run before permitting application. No command here starts an import or publishes a listing.

## Refresh and rollback

New releases must still be less than 26 hours old. At minute 17 of every hour, the database job `brilstash-full-hourly` rechecks the approved pilot and expanded stock, identity, price and purchase URL against live sources. A successful check gives that same immutable release another 26 hours of read eligibility. Every page still checks live eligibility. Retries never change the source timestamp, release, page order, credential or endpoint. BrilStash controls its own import schedule.

Verify that the job is active after deployment. If no recent successful check appears, inspect cron failures and the live catalogue before expiry. The next hourly run retries automatically. On a mismatch, do not force a timestamp update. A changed price or unavailable listing can stop reads immediately. This job does not publish new listings, regenerate descriptions or images, or switch snapshots. Changes require the replacement procedure below.

```sql
SELECT j.active,j.schedule,d.status,d.end_time
FROM cron.job j LEFT JOIN LATERAL (
  SELECT status,end_time FROM cron.job_run_details WHERE jobid=j.jobid
  ORDER BY runid DESC LIMIT 1
) d ON true WHERE j.jobname='brilstash-full-hourly';

SELECT r.digest, f.checked_at, greatest(r.source_time,f.checked_at)+interval '26 hours' AS deadline
FROM private.brilstash_full_releases r
LEFT JOIN private.brilstash_full_refreshes f ON f.release_id=r.id
WHERE r.revoked_at IS NULL;
```

For replacement, pause imports and revoke the exact old generation under the database operator account. Verify one affected row. After closure, confirm all admitted requests, queued work and retries have completed or been discarded. Record that drain against the old digest and the reviewed successor. Without this evidence leave reads closed. Never edit payloads. Apply and pin the new reviewed digest as above. Expect unavailable responses during the transition. For an urgent incident suspend the installation first. To return to the pilot, keep imports paused, revoke the expanded release, remove the variable, redeploy and verify the seven before any resumption. A smaller response must never be interpreted as permission to delete previously imported listings.

```sql
UPDATE private.brilstash_full_releases SET revoked_at = clock_timestamp()
WHERE installation_id = :'installation'::uuid AND digest = :'old_digest' AND revoked_at IS NULL;
```

Only after the drain is confirmed, record its evidence reference. The database refuses replacement without a receipt for this exact transition. The first expansion has no previous multipage release.

```sql
INSERT INTO private.brilstash_full_drains(previous_digest,next_digest,evidence_ref)
VALUES (:'old_digest', :'reviewed_digest', :'drain_reference');
```

### Scheduled replacement for Ogabassey

The manual drain procedure above applies to manually pinned releases. Scheduled mode requires a separate operator opt-in after migration and web deployment. Confirm the existing installation, production root digest, partner schedule and credential revision. Insert only the active release into the control table, leaving the default four-hour overlap protection intact.

```sql
INSERT INTO private.brilstash_rotation(installation_id,root,current_digest)
SELECT installation_id,digest,digest FROM private.brilstash_full_releases
WHERE installation_id=:'installation' AND digest=:'production_root' AND revoked_at IS NULL;
```

Check one inserted row. Keep BRILSTASH_FULL_DIGEST at the original root. Run the BrilStash catalogue refresh workflow on main after the longer of four hours or the configured partner drain plus response and promotion allowances. It uses the existing operator connection to rebuild and rehearse every page. Compare the active digest, product count and last page with the rehearsal. The hourly validator continues to check unchanged releases. Changed sources may interrupt reads until the next successful build. Investigate workflow failures, changed pilot rows, identity changes and removals above ten percent before retrying. The original seven remain bound to their approved generation.

BrilStash documents a daily 23:59 Lagos fetch. Publication pauses from 22:40 to 00:30 UTC. Each successful page extends a one-hour lease. Because downloads can overlap, every successful page delays replacement for at least four hours. For a manual switch, disable the workflow, drain and remove the rotation row in the manual replacement transaction. Restart from page one after an idle hour. Use X-Catalogue-Digest for strict continuity across retries. Without a client token, overlapping pulls after a lease expires cannot be distinguished. Server leases cover feed reads only. They cannot confirm partner queue or listing approval. A deferred run retries on the next schedule. Disable the workflow to freeze publication. Suspend the installation for an emergency stop. Keep the current root mapping in place while serving successors.
