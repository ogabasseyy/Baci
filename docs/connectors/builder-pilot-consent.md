# Private builder consent on usebaci.com

Supabase sends the browser to `/auth/builder-oauth/authorize` on the configured site. The dedicated Contabo broker handles the later store grant. Keep the shared site URL, commerce issuer and existing connector registrations unchanged.

The exact production consent origin is `https://usebaci.com`. The upstream app registers `https://builder-auth.usebaci.com/upstream/callback` as its dedicated return URL. The route pins both values so preview hosts and other Baci connectors do not acquire the ability to submit this pilot consent or receive its authorization code. The issuer check uses the deployed Supabase project URL.

## Release

Configure these server-only settings on the Baci web project before building the reviewed release.

- `BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID` identifies the Supabase OAuth application registered for the dedicated broker callback. It differs from the public ChatGPT client ID.
- `BACI_BUILDER_UPSTREAM_OAUTH_OWNER_ID` identifies the synthetic pilot owner's Supabase Auth user. Use the same owner as the broker.

The route uses the signed-in user's Supabase session. It needs no client secret or service role. Keep credentials, authorization URLs and temporary codes out of release evidence. Use the normal coordinated prebuilt web deployment. A Contabo restart cannot install this route.

## Verify

Start a fresh connection in the unsubmitted OpenAI draft. Confirm that sign-in returns to the consent page. Decline once and verify that ChatGPT stays disconnected. Start again, approve the account connection and inspect the separate store grant. Confirm only the synthetic merchant appears. Discover the builder tools, create a private draft, revise it and check the interactive preview. Stop before publication, orders, payments or submission.

## Disable

Disable new pilot access at the dedicated broker and restore the previous web release if needed. Removing the two bindings on a fresh web deployment disables new upstream consent. Disabling consent alone does not revoke previous grants. Revoke the synthetic connection separately when retiring the pilot.
