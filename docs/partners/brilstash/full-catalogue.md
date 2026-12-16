# Ogabassey expanded feed staging

The public feed still serves the seven approved listings. The expanded reader runs on a random loopback port during verification only. A fresh per-run bearer stays in memory. The command never requests a partner import, changes an installation or writes to the database. The staged files are private operator data. Never publish them or commit them to Git.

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
- The dry run requests the fixed feed path with `min_price=250000` and up to 100 items per page. It compares the ordered, complete response and totals on every page against a single snapshot. Each read carries the same `X-Catalogue-Digest`. An expired snapshot, oversized page or mismatch fails verification.
- Keep the [pilot handoff controls](operator-runbook.md) in place. Before any production cutover, obtain Ayomide’s readiness confirmation and agree on pagination, retry pacing (the current live limit is 30 reads per minute), removal semantics and a complete dry import. A partial pull must never reconcile removals. Require one immutable generation across the entire pull and retries. Review and approve the exact fresh candidate separately. Retain the last known good generation on failure.
- This change has no production switch. Production integration must preserve installation-bound authentication, rate limiting, suspension, withdrawal and rollback. Do not turn off the pilot guards, route around them, reuse the local verification token, or publish the operator artifact.
