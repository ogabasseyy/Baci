# Ogabassey Santa 2026 Email Campaign Playbook (Dec 10, 2026 – Jan 1, 2027)

## 1. Pre-Flight Checklist (Do Before Dec 10)
1. **Renew `ogabassey.com` at Namecheap before Dec 19, 2026** (enable auto-renew).
2. **Fix sender reputation before sending:**
   - Remove `bolakale30@gmail.com` as Reply-To; use `support@ogabassey.com`.
   - Enable custom sending domain (`ogabassey.com`) inside Baci (`/dashboard/settings/email-domain`) and configure Custom Return Path (`zcmp`) if sending via Zoho Campaigns.
   - Export/suppress the **113 unsubscribes** and **138 hard bounces** from `Active Subscibers` (7,588 contacts) plus any `email_suppressions` rows in Supabase.
   - Never blast `not subscribed` (10,982 contacts) — sending to unsubscribed/unverified contacts causes immediate spam traps and 19%+ bounce rates.

---

## 2. Staged Warm-Up & Send Calendar
Code-ready templates live in:
- `apps/web/src/lib/email-templates/santa-2026-campaigns.ts`
- `apps/web/src/lib/email-templates/santa-2026-followups.ts`

| Window | Template ID | Audience Segment (Warm-Up Order) | Subject A / Subject B |
|---|---|---|---|
| **Dec 10–12, 2026** | `santa-2026-vip-warmup` | **2026 buyers & recent openers (~500–1,500)** | A: `{Name}, Santa is loading the sleigh — VIP early wishlist access`<br>B: `Early access before Dec 22: tell Santa your 2026 gadget wish` |
| **Dec 16–18, 2026** | `santa-2026-countdown` | **Active 90-day engaged subscribers** | A: `{Name}, 4 days to go: how Santa 2026 deals work`<br>B: `Countdown to Dec 22: name your gadget & budget` |
| **Dec 22, 2026** | `santa-2026-launch` | **Full cleaned active list** | A: `Santa is LIVE at Ogabassey — make your wish today`<br>B: `{Name}, Santa's Workshop is open (Dec 22–31)` |
| **Dec 29–30, 2026** | `santa-2026-final-hours` | **Cleaned active list + unredeemed Santa leads** | A: `Final 48 hours, {Name}: Santa leaves Dec 31`<br>B: `Last chance for 2026 Santa gadget deals` |
| **Jan 1, 2027** | `santa-2026-new-year-2027` | **Cleaned active list + Dec gift buyers** | A: `{Name}, 2027: Your System Upgrade is Ready`<br>B: `Happy 2027! Upgrade your work & daily tech` |

---

## 3. Smart Behavioral Follow-Up Triggers
1. **`santa-wish-granted-followup` (+2h & +24h):** Trigger when `santa_interactions.interaction_type = 'wish_granted'`, `customer_email IS NOT NULL`, and no paid `order_id` exists yet.
2. **`santa-wish-denied-bnpl-followup` (+4h):** Trigger when `interaction_type = 'wish_denied'` and `customer_email IS NOT NULL` — pitches the 30% Christmas Cheer installment option.
3. **`santa-non-opener-resend` (+48h):** Resend once to engaged subscribers who did not open the Dec 22 Launch email, using a fresh subject line.

---

## 4. Provider & Cost Decision: Zoho CPaaS vs. Resend vs. AWS SES
- **Transactional email (`orders@`, `hello@`, auth, digests): Keep Zoho CPaaS (ZeptoMail).**
  - Paid **₦20,693.75** on Nov 1, 2026 for 10 credits (100,000 emails valid through Apr 30, 2027; ~$2.50 / 10k).
  - Supports NGN Paystack billing and per-merchant custom domains already built in Baci.
  - **Policy rule:** Never send marketing/promotional broadcasts over Zoho CPaaS.
- **Marketing email & Baci multi-tenant in-app sender:**
  - **Resend Marketing:** $40/mo (5k contacts) or $80/mo (10k contacts) + $20/mo per 100 extra custom domains. Good DX for a single store, expensive per-contact pricing for a multi-tenant platform.
  - **AWS SES (Recommended for Baci native sender):** ~$0.10 per 1,000 emails ($0 contact fees, unlimited merchant domains, SNS bounce/complaint webhooks into `email_suppressions`). Sending all 5 Santa campaigns to 7,500 contacts costs ~$3.75 total (~₦6,000).
