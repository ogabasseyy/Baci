# Baci Merchant Inbox Realtime Worker

Lightweight Cloudflare Worker + Durable Object (`MerchantInboxHubDO`) using the **WebSocket Hibernation API** to push zero-PII wakeup signals to connected merchant admin apps (`mobile-admin` and web `/dashboard/messages`).

## Deploy

```bash
cd cloudflare-inbox-realtime-worker
npx wrangler secret put INBOX_REALTIME_SECRET
npx wrangler deploy
```

## Vercel Environment Variables

Set these on `apps/web` (Vercel):

- `MERCHANT_INBOX_REALTIME_URL`: The deployed Worker HTTPS origin (e.g. `https://baci-merchant-inbox-realtime.<subdomain>.workers.dev` or a custom domain like `https://inbox-rt.usebaci.com`)
- `MERCHANT_INBOX_REALTIME_SECRET`: The exact same 32+ character secret stored via `wrangler secret put INBOX_REALTIME_SECRET`

If either env var is unset, the mobile and web clients automatically fall back to polling with zero errors.
