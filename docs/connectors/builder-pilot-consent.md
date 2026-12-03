# Private builder consent on usebaci.com

Supabase sends the browser to `/auth/builder-oauth/authorize` on the configured site. The dedicated Contabo broker handles the later store grant. Keep the shared site URL, commerce issuer and existing connector registrations unchanged.

The exact production consent origin is `https://usebaci.com`. The upstream app registers `https://builder-auth.usebaci.com/upstream/callback` as its dedicated return URL. The route pins both values so preview hosts and other Baci connectors do not acquire the ability to submit this pilot consent or receive its authorization code. The issuer check uses the deployed Supabase project URL.

## Release

Configure these server-only settings on the Baci web project before building the reviewed release.

- `BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID` identifies the Supabase OAuth application registered for the dedicated broker callback. It differs from the public ChatGPT client ID.
- `BACI_BUILDER_UPSTREAM_OAUTH_OWNER_ID` identifies the synthetic pilot owner's Supabase Auth user. Use the same owner as the broker.

The route uses the signed-in user's Supabase session. It needs no client secret or service role. Keep credentials, authorization URLs and temporary codes out of release evidence. Use the normal coordinated prebuilt web deployment. A Contabo restart cannot install this route.

## Upstream compatibility

- The live pilot returned a 32-character lowercase alphanumeric authorization ID. The pinned GoTrue release creates a 32-character ID using unpadded lowercase Base32. The route treats it as opaque and accepts the observed lowercase alphanumeric form. The client ID and owner ID remain UUIDs. [GoTrue authorization ID generation](https://github.com/supabase/auth/blob/v2.197.0/internal/models/oauth_authorization.go#L83-L87) · [GoTrue Base32 encoding](https://github.com/supabase/auth/blob/v2.197.0/internal/crypto/crypto.go#L169-L184)
- The pinned GoTrue callback builder adds the code and state on success, or the error, description, and state on denial. It does not add `iss`. The route accepts that callback shape and validates a present `iss` against the configured Supabase Auth issuer. The broker still validates state, PKCE, and the token response. [GoTrue callback builders](https://github.com/supabase/auth/blob/v2.197.0/internal/api/oauthserver/authorize.go#L570-L594)

## Redirect-only client binding

When Supabase returns pending authorization details, the consent route checks the client ID, owner, scope, request ID, and exact callback. An auto-approved response can contain just a redirect URL. The consent route validates the signed-in pilot owner and the callback, then the broker alone establishes the code's client binding. The broker requires its browser-bound transaction, checks state and PKCE, and exchanges the code with its configured Supabase client credentials. GoTrue rejects an exchange if the authorization code belongs to a different OAuth client. [GoTrue code exchange client check](https://github.com/supabase/auth/blob/v2.197.0/internal/api/oauthserver/handlers.go#L340-L368)

## Browser continuation

The apex consent form uses a short-lived, host-only cookie to deliver a same-origin result document. That document opens the fixed broker callback in a new GET, which keeps the browser's form security policy in place. The legacy consent page receives only the opaque GoTrue authorization ID. The broker's separate browser cookie binds the exact expected OAuth state, PKCE verifier and nonce to the grant attempt. The broker consumes that transaction before completing the provider exchange and checks that the linked access-token identity matches the ID-token subject. A state mismatch or an absent or consumed transaction requires a fresh connection. The new-merchant continuation also checks the state against its signed onboarding intent before navigating.

During setup, verify that `https://builder-auth.usebaci.com/upstream/callback` is registered only on the dedicated upstream Supabase OAuth client and that the web and broker client IDs refer to that same registration. Do not reuse the callback in other OAuth client registrations. The browser may reach the broker before an incorrectly bound code is rejected there.

## Verify

Start a fresh connection in the unsubmitted OpenAI draft. Confirm that sign-in returns to the consent page. Decline once and verify that ChatGPT stays disconnected. Start again, approve the account connection and inspect the separate store grant. Confirm only the synthetic merchant appears. Discover the builder tools, create a private draft, revise it and check the interactive preview. Stop before publication, orders, payments or submission.

## Disable

Disable new pilot access at the dedicated broker and restore the previous web release if needed. Removing the two bindings on a fresh web deployment disables new upstream consent. Disabling consent or stopping a reconnect leaves existing permissions in place.

To remove an existing ChatGPT connection, ask the pilot operator to disable access and arrange broker connection revocation for the synthetic owner. The dashboard's ChatGPT connection management route is feature-gated and is not the pilot's public revocation path. To remove the separate upstream Supabase permission, use the synthetic owner's authenticated session to call `supabase.auth.oauth.revokeGrant({ clientId })` for the configured upstream client UUID. This revokes the consent and invalidates the client's refresh tokens. Use both steps when retiring an already-linked pilot. [Supabase grant revocation](https://supabase.com/docs/reference/javascript/oauth-server-revokegrant)
