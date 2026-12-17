# Ogabassey expanded feed staging

The public feed still serves the seven approved listings. Staging runs an isolated preview on a random loopback port. The production reader is disabled by default. A fresh per-run bearer stays in memory. The command never requests a partner import, changes an installation or writes to the database. The staged files are private operator data. Never publish them or commit them to Git.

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

Each release expires 26 hours after source capture. Stage and review the next snapshot well before expiry. A stale, suspended, revoked or mismatched release fails closed. A pilot or credential revision change requires a fresh release. No automatic refresh or switch is installed.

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
