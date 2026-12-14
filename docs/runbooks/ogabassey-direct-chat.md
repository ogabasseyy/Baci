# Ogabassey direct shopping chat pilot

## Routing

Set NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT to true at build time to pilot on the ogabassey storefront. The default remains off. Other stores retain the configured launcher. Rebuild with the flag removed to roll back.

The storefront uses its own shopping widget and /api/chat. Baci already handles model selection, catalogue verification, signed shopping context where available and order actions. The seasonal letter flow keeps its own existing route. No new model key or standalone service is required in this path. The new standalone Ekaette text API is an independent integration for trusted backends.

When the pilot is active, ordinary shopping does not start the Chatwoot SDK. The headset and Contact support action explicitly open a separate support chat when configured. Existing explicit support links may also open it. Chat history is not copied and a staff member is not assigned by this change. An already opened session can remain connected.

For eligible single-unit SKU matrices, Options reads a public product snapshot scoped to the store and product. The card restores an exact variant ID if one is supplied. The full configuration list supports sparse combinations. Add to cart checks the variant again and asks for review if price or attributes change. Other purchase rules, including condition offers and minimum quantities above one, stay on the product page.

## Verify a preview

1. Use a fresh guest session. Confirm only one launcher and no inbox SDK load during an ordinary shopping question. Block the inbox origin and repeat.
2. Ask for an iPhone, change colour and storage, check the picture, ask a stock follow-up, then add the desired option. Check the same SKU, photo and total in the shared cart and checkout after refresh and tab closure. Stop before placing an order.
3. Recheck a price change and a removed variant. Neither should silently add a different item.
4. Test support separately with the inbox available. Confirm an explicit request starts it and the shopping session remains usable afterward.
5. Compare first-card latency, unavailable replies, duplicate cart lines and checkout resume failures against the current storefront. Verify the default launcher for another merchant and with the switch off before expanding the pilot.
