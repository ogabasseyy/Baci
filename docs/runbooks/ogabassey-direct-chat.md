# Ogabassey direct shopping chat pilot

## Routing

Set NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT to true at build time to pilot on the ogabassey storefront. The default remains off. Other stores retain the configured launcher. Rebuild with the flag removed to roll back.

The widget posts to Baci’s /api/chat. Set OGABASSEY_VPS_CHAT_ENABLED to true and provide the server-only OGABASSEY_VPS_CHAT_TOKEN in Production to enable the authenticated Ekaette pilot for same-origin Ogabassey web shopping turns. Baci sends the current question, up to four groups of prior catalogue identifiers and the resolved merchant ID. It omits system turns, session IDs, shopping headers and all previous free text. The VPS uses its own model credentials and a read-only public catalogue. Baci verifies each returned product and selected variant before rendering. Look for x-baci-chat-backend set to ekaette-vps on successful pilot replies. Missing credentials, timeouts and invalid cards leave the local responder in control. Set OGABASSEY_VPS_CHAT_ENABLED to false and redeploy to keep the direct widget with local answers. The Santa letter and account actions retain their dedicated paths.

When the pilot is active, ordinary shopping does not start the Chatwoot SDK. The headset and Contact support action explicitly open a separate support chat when configured. Existing explicit support links may also open it. Chat history is not copied and a staff member is not assigned by this change. An already opened session can remain connected.

For eligible single-unit SKU matrices, Options reads a public product snapshot scoped to the store and product. The card restores an exact variant ID if one is supplied. The full configuration list supports sparse combinations. Add to cart checks the variant again and asks for review if price or attributes change. Other purchase rules, including condition offers and minimum quantities above one, stay on the product page.

## Data and trust

The storefront route is public. Host, Origin and feature headers select the web experience. They cannot authenticate callers outside a browser. Before any pilot request, the existing chat route applies its per-instance limit of 30 requests per IP per minute. Before catalogue verification, Redis limits each trusted visitor address to 15 requests a minute and 60 an hour. A denied visitor does not consume the shop allowance. Unknown visitors share one bucket. The pilot also uses separate shared Redis limits of 30 requests per minute and 240 per hour for Ogabassey across all instances. Both windows must admit a request before the VPS can be called. A denial or Redis outage leaves the local responder in control. Its own paid calls have independent limits. Monitor the tenant rate limiter warnings for ekaette-web-pilot and disable OGABASSEY_VPS_CHAT_ENABLED and redeploy if needed.

The VPS is an Ogabassey-operated assistant. The pilot keeps detected recipient phrases and pairs of title-cased words local. Names made from ordinary shopping words can still pass, especially in lower case. For example, “iphone 11 max white” can describe a model and colour or contain a name. Treat forwarded questions as potentially personal and avoid logging their content. The current shopping question is free text and can include information a shopper volunteers. The initial pilot restricts outbound vocabulary to public shopping terms and common model identifiers. Messages with unfamiliar words stay on Baci. Eligibility checks keep detected personal details, contact requests and transaction turns on Baci. They cannot guarantee anonymisation. Baci sends no earlier message text. The VPS checks previous identifiers against the bound store before using them, keeps no chat transcript and requests model responses with storage disabled.

Only NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT is required at build time. Supply OGABASSEY_VPS_CHAT_ENABLED and OGABASSEY_VPS_CHAT_TOKEN at server runtime. Keep the production token in the Production server environment only. Never export it on shared development hosts or place it in local environment files. The uncached web dev and start tasks pass server variables to Next.js, so use an isolated non-production credential for local tests. The existing API accepts 50 messages including the current question. The regular Ogabassey widget keeps the most recent 49 successful messages for either backend. Earlier messages are outside the request window.

Keep request body logging disabled on the VPS, including in middleware and tracing. When deploying, send a synthetic shopping question, confirm the route appears in access logs and check that the question is absent. Report counts only. Review ambiguous shopping terms before expanding coverage. For history the bridge retains up to four complete groups of up to three cards each, with six distinct catalogue lookups across the groups.

If the latest card can no longer be verified, Baci answers locally with the full request window, even if a new model is mentioned. A new product name can be part of a comparison. Dropping the earlier selection could change the question. Once the latest group is valid, earlier stale groups are omitted.

For tracked configurations with a purchase flag but no quantity, the storefront keeps the quantity unknown and limits verified additions to one unit. This is a conservative cart limit. It does not mean only one remains. Unmanaged stock stays uncapped.

Baci treats returned text as shopping advice. It rejects payment instructions, action claims, foreign currencies and prices outside the verified displayed cards. For a selected SKU the only eligible price is that exact variant price. Baci replaces availability claims with an online offer built from the selected live variant. Unresolved stock claims fall back locally. Recommendations remain model narration. Only a fresh catalogue read can authorize a selection or cart add. No model reply can directly create an order, collect money or reserve stock.

## Verify a preview

1. Use a fresh guest session. Confirm only one launcher and no inbox SDK load during an ordinary shopping question. Block the inbox origin and repeat.
2. Ask for an iPhone, change colour and storage, check the picture, ask a stock follow-up, then add the desired option. Check the same SKU, photo and total in the shared cart and checkout after refresh and tab closure. Stop before placing an order.
3. Recheck a price change and a removed variant. Neither should silently add a different item.
4. Test support separately with the inbox available. Confirm an explicit request starts it and the shopping session remains usable afterward.
5. Compare first-card latency, unavailable replies, duplicate cart lines and checkout resume failures against the current storefront. Verify the default launcher for another merchant and with the switch off before expanding the pilot.
