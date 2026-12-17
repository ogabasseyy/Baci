# Jumia manual listing updates: prepared, not enabled

Baci no longer pushes inventory changes from the scheduled Self Authorization
or legacy OAuth order-sync worker. Order processing is unchanged. The old
inventory and product-override endpoints are retired. Existing overrides and
stock cursors remain stored; the new price path does not use those values.
Use Jumia Vendor Center for price or stock changes while Baci updates are
unavailable.

## R6 boundary

- The manual-price endpoint accepts one exact integration, mapping and
  idempotency key, with no client-supplied value or approval flag. The database
  checks merchant permission independently. The default gate rejects new
  requests with 503; a matching replay returns the original protected state.
- When eventually enabled, the worker must resolve the current Baci product
  price (or the exact variant's override). The protected R4 create settlement
  identifies the original listing; neither a cached approval nor a synced
  mapping is authorization. Routine credential rotation preserves that
  historical identity but invalidates preparation against the old revision.
  The trusted worker additionally needs the current grant, a fresh exact
  approval and independent evidence that the wire operation preserves global
  and other-client pricing.
- One outstanding intent holds a remote environment/shop/seller SKU across
  connections and operations. A committed attempt starts **outcome unknown**.
  A received feed ID means **submitted**, not applied. Exact terminal feed
  success and a matching fresh catalog readback are both required to confirm.
  An ambiguous failure or a matching catalog value alone never frees the
  scope or causes replay. Mapping deletion or disconnect preserves attempted
  history and cancels unsent work; queued intents also expire after 30 minutes.
  The shared quota handoff is at most 250 ms from claim to send.
- Stock stays independently disabled: its provider update has no
  business-client selector. A recorded legacy feed or accepted cursor cannot
  establish application. This release does not revise confirmed stock values.

## Before any activation

R6 installs no scheduler, dispatch credential, worker login, runtime adapter
or automatic reconciliation. The source-only worker ports and SQL transitions
are tested with synthetic inputs, not a real Jumia account. Require an
owner-approved, separately reviewed runtime and mapping-grant cutover,
verified target-only provider scope per operation, a bounded and no-replay
commit-to-send adapter, and an operator path for unresolved legacy feeds or
held attempts before enabling a merchant action. Treat standalone merge,
receipt acceptance and a matching cache observation as different events.
