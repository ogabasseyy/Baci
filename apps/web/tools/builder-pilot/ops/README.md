# Contabo builder pilot

Stage the reviewed release under `/opt/baci-builder-pilot/releases` and switch the root-owned `/opt/baci-builder-pilot/current` symlink only after artifact verification. The production Next build must use `NEXT_PUBLIC_ROOT_DOMAIN=builder-mcp.usebaci.com` and the same Supabase project URL and publishable key as the runtime. Use Node at `/opt/baci-ci-node/bin/node`.

The root-owned state directory is `/var/lib/baci-builder-pilot`. The non-login `baci-builder-pilot` account owns its private config, artifacts, runner config and jobs subdirectories. The separate non-login `baci-builder-verifier` account owns only its verifier config subdirectory. Keep the jobs directory empty before starting the runner. All credential files passed directly to the Node processes must have mode `0600` and their service account as owner.

## Build and check the private release

Install the pinned workspace dependencies and the separate frozen lockfile under `apps/web/tools/builder-auth` on Linux. As the unprivileged build account, set `BUILDER_PRIVATE_PILOT=1`, the dedicated root domain, `NEXT_PUBLIC_SUPABASE_URL` and the matching publishable `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Run `apps/web/tools/builder-pilot/build-next.sh`. This limits static generation to the private routes and uses offline storefront reads. Keep the build free of privileged web credentials. Verify the resulting route manifest and make the release read-only to the runtime accounts.

Run `pnpm exec tsc -p tsconfig.builder-pilot.json` from `apps/web`. Check the separate broker, verifier and runner units before exposing the public hosts. The signed runner waits 91 seconds on startup before accepting work. Check the actual endpoint after this interval. A running process alone does not prove readiness.

The normal Supabase consent route at `https://usebaci.com/auth/builder-oauth/authorize` is deployed separately with the platform release. Verify that route before repeating the full ChatGPT browser flow through discovery, consent, private edit, build, and preview. Local tests cover the isolated contracts and cannot establish live acceptance.

The default pilot accepts one existing synthetic store and its owner. An optional enrollment adds one verified synthetic email for new-merchant testing. Preserve the legacy builder and commerce registrations. Register the exact ChatGPT callback shown for the dedicated public PKCE client. Verify issuer discovery, protected-resource metadata and consent before testing upload, build, revision and authenticated preview. Stop before publication or checkout submission. Keep reviewer credentials and ticket URLs out of logs and evidence.

### New-merchant rehearsal

Configure the optional `onboarding` object with a fresh synthetic email, a new enrollment UUID, business name, requested private slug, a fixed enrollment start time (`notBefore`, Unix milliseconds), and a separate 32-byte base64url signing key. Keep the start time and enrollment UUID stable across retries. The production apex needs the same email and key in its server-only `BACI_BUILDER_ONBOARDING_EMAIL` and `BACI_BUILDER_ONBOARDING_KEY` settings. Preserve the existing broker signing, vault, cookie and upstream OAuth credentials when updating an installed pilot.

Start the connection from the private ChatGPT draft. Declining on the branded Baci screen must return to the client before an email or store is created. On approval, verify the new email and follow the callback back to ChatGPT. Confirm tool discovery, read the linked store, build and edit a private preview, then reconnect and verify the same store is returned. Record the verified store count and publication state without recording email codes, private links or signed intents. A direct MCP probe covers a different entry point and cannot establish that ChatGPT completed the flow.

When refreshing the active Caddy fragment, retain the host-local OpenAI domain verification matcher, response and import. Keep its proof value on the host. Compare the effective configuration before reloading, then confirm the existing proof URL still returns its expected response without recording the value.

The MCP proxy writes a single client IP from its immediate socket peer for rate limiting. The Node listener strips forwarded headers and restores only this validated IP for MCP requests. Use a DNS-only record for `builder-mcp.usebaci.com` so Caddy is the direct TLS terminator and the socket peer is the actual client. An upstream CDN or load balancer would make all of its clients share that proxy’s rate-limit budget. Review a trusted client identity policy before adding either. Treat local access to port 18790 as trusted for rate-limit attribution. Keep direct access limited to the managed host and allow Caddy as the sole application caller. OAuth and merchant authorization are checked independently.

## Operator inputs

Put `auth-input.json` under root-only `/etc/baci-builder-pilot` with mode `0600`. It takes the dedicated synthetic `actorUserId` and `merchantId`, the exact ChatGPT `callback`, Supabase `publishableKey`, and `connectionTtlSeconds`. Run `node --import tsx tools/builder-pilot/ops/generate-auth-config.mjs` from the staged `apps/web` directory as root. It selects fields from the existing upstream and broker registrations and installs newly generated signing, cookie and vault configuration. It copies the existing Supabase CA and creates the root-only `web.env` for Next's public project settings. Verify the operator's upstream OAuth registration has the exact `https://builder-auth.usebaci.com/upstream/callback` before startup.

Use the same project and verified session-pooler endpoint as the broker for the verifier login. The verifier has its own login, `baci_experience_verifier_login`, granted only the `baci_experience_verifier` role, without inheritance or admin privileges. The verifier runtime validates the session, memberships and query deadlines before accepting work. Have the database operator provision that login through their authorized workflow, preserving the existing NOLOGIN role and its grants. Store the resulting connection URL in root-only `verifier-registration.json` as the single `databaseUrl` field under `/etc/baci-builder-pilot`. Use the full pooler username with the matching project reference when applicable. Do not place passwords on a shell command line. The verifier uses the same verified Supabase CA as the broker, installed separately from runner TLS trust.

Install the reviewed toolchain pin as root-owned `/opt/baci-experience-builder-pilot/pin.json` after inventorying the exact private compiler and browser rootfs copies and checking them against the trusted toolchain. Then run `node --import tsx tools/builder-pilot/ops/generate-runtime-config.mjs` from the staged web app as root. It installs matching per-service runtime configuration and independent signing keys. Both generators reject existing output files. Rotate credentials in a coordinated service maintenance window.

## Private runner

The bounded verifier listener returns an empty HTTP 413 for an oversized body and HTTP 400 for invalid UTF-8 or an authenticated request with invalid JSON or schema. Signature and authorization failures retain their separate statuses. The web adapter continues to present a generic verifier failure to MCP callers. Use synthetic status probes to verify expected denials. Cloudflare’s aggregate Worker request and execution-error metrics can help diagnose relay availability. Keep payloads, ticket URLs, request headers and credentials out of traffic exports and logs.

The runner listens on `127.0.0.1:18794`, the TLS relay on `127.0.0.1:18795`, and the verifier on `127.0.0.1:18796`. Resolve `builder-runner.baci.internal` to IPv4 loopback locally. Use a dedicated CA and server certificate with that exact SAN. Configure the TLS relay via its packaged unit. Install the public CA as `runner-ca.crt` in the web and verifier config directories. Use fresh certificates before the current 30-day rehearsal trust expires.

Run the basic offline sandbox rehearsal as the pilot account:

```sh
runuser -u baci-builder-pilot -- /opt/baci-builder-pilot/rehearse-rootless.sh
```

The smoke runs a non-root OCI guest with a read-only root and loopback only. The outer RootlessKit wrapper uses the host network; runsc disables guest networking. The runner unit enforces memory, swap, CPU and process limits around the one-at-a-time guest. Qualify the signed end-to-end build and independent verification against the exact staged release.

## Public routing and rollback

`pilot-closed.caddy` provisions the three exact hostnames while returning generic HTTP 503 responses. Verify each dedicated A record and public TLS issuance while the vhosts are closed. `pilot.caddy` enables only the required public broker, MCP and owner-preview paths. The browser execution relay on port 18792 is authorized by a separate origin key. Use `install-origin-key.py` to deliver the same scoped key as the separate Cloudflare Worker secret over a private input stream. Systemd passes the origin file to the output listener as a service credential. Caddy forwards only to IPv4 loopback at `127.0.0.1`. Keep those upstream addresses pinned because pilot ingress explicitly requires that peer address. The public output vhost accepts GET only and limits routing to the ticket path prefix. The private output listener validates the complete resource path, the pinned host and the origin key. Keep the Worker as the only public delivery path. It enforces browser Fetch Metadata before forwarding, and the authenticated origin only accepts the dedicated relay key. Use GET for the external synthetic preview check. An authenticated HEAD diagnostic belongs on the private loopback listener. Keep the key out of Caddy configuration, shell command lines and logs. The pilot site blocks discard access logs and return a static body on proxy errors. Keep Caddy runtime logging out of debug mode so errors handled by those routes do not log request details. Enable the active fragment only after listener readiness, exact callbacks, and the origin's keyed request and cookie-handling checks pass.

For rollback, restore the closed fragment, validate and reload Caddy, then stop the pilot units and disable the Worker relay. Preserve the existing Caddy chat configuration, private artifacts and authorization storage, revocation state, and restrictive database grants. Use an earlier artifact only after checking storage and authorization compatibility.
