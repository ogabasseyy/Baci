# Ogabassey Design System — Stamp, Sticker & Puzzle Edition (`design.md`)

> **Scope:** Canonical visual, component, and email-rendering guide for **all AI agents and developers** designing storefronts, promotional campaigns, landing modules, and transactional/marketing emails for **Ogabassey** (`ogabassey.com`).

---

## 1. Brand Personality & Visual DNA

Ogabassey blends **bold Nigerian tech-commerce authority** with **tactile, collectible playfulness** (inspired by `ogabassey.com` + `chowdeck.com`):

- **Warm × Dark Contrast:** Warm vanilla cream inbox/page canvas (`#FFF7EB`) anchored by espresso charcoal brand bars (`#1A110F`) and deep cocoa hero stamps (`#221410`).
- **Tactile Postage Stamps & Collectible Stickers:** Dashed perforated voucher borders (`border: 2px dashed #1F1210`), serrated crimson/cocoa postage-stamp banners, tilted `"✓ SANTA APPROVED"` ink seals, and 2×2 puzzle-piece bento tiles (`STAMP 01`–`04`).
- **Neo-Brutalist Ink Depth:** Crisp dark espresso ink outlines (`#1F1210`) with hard offset shadows (`4px 4px 0 #1F1210` on CTAs, `3px 3px 0 #1F1210` on sticker cards, `6px 6px 0 #1F1210` on outer containers).
- **Accessible Tech Humor & Local Trust:** Verified devices, real Naira (`₦`) pricing, transparent 30% installment Cheer Plans, and optional Ogabassey Assurance.

---

## 2. Canonical Color Palette

Always use these exact hex tokens (for storefronts, also respect CSS variables where themed components apply):

| Token / Role | Hex | Usage |
| :--- | :--- | :--- |
| **Ogabassey Red** (Primary CTA / Accent) | `#D62027` | Primary pill buttons, brand accent `"Oga"`, approved pricing highlight |
| **Espresso Header / Footer** | `#1A110F` | Top brand header bar, dark footer bar |
| **Deep Cocoa Hero** | `#221410` | Postage-stamp hero banner backdrop |
| **Ink Outline / Primary Text** | `#1F1210` | Headlines, borders, hard offset shadows, primary body emphasis |
| **Cocoa Subtitle** | `#574844` | Subtitles, secondary lead paragraphs |
| **Muted Stone** | `#78716C` | Micro-labels, row keys, footnotes, muted footer links |
| **Warm Vanilla Canvas** | `#FFF7EB` | Outer canvas background |
| **Ticket Cream** | `#FFFBF3` | Dashed postage-stamp voucher & summary cards |
| **Sunburst Gold** | `#F7C948` | Sunburst seals, VIP pass pills, footer contact links |
| **Santa Emerald** | `#045736` | Approved seals, savings indicators, live badges, BNPL highlights |
| **Puzzle Tile — Rose** | `#FFF1F2` | Flagship phones / urgency tile (`STAMP 01` / Rose pill `#FFE4E6`) |
| **Puzzle Tile — Mint** | `#ECFDF5` | Laptops / BNPL Cheer Plan tile (`STAMP 02`) |
| **Puzzle Tile — Lemon** | `#FEF9C3` | AI Deal Maker / countdown tile (`STAMP 03`) |
| **Puzzle Tile — Sky** | `#E0F2FE` | Payment plan / delivery tile (`STAMP 04`) |
| **Puzzle Tile — Indigo Trust** | `#EEF2FF` | Verified Warranty / Ogabassey Assurance trust tile |

---

## 3. Official Brand Assets & Mascots

- **Official Wordmark:** `apps/web/src/components/storefront/ogabassey/layout/logo.tsx` (`Ogabassey®`: red `#D62027` circle `"O"` with two horizontal white D-bars + red `ga` + ink/white `bassey®` — **never** prepend a separate `B` circle or use transparent white PNGs on dark CSS bars in emails).
- **Storefront Pattern:** `apps/web/src/components/storefront/ogabassey/components/GadgetPattern.tsx` (140×140 subtle gadget doodle pattern behind dark stamp headers).
- **Santa Mascot:** `apps/web/public/african-santa-head.svg`.
- **Canonical Email Tagline (Short):** `"Good Tech. Great Value."` (keep copy directly under the header/footer logos short and single-line on mobile).
- **R2 Email Assets Base URL:** `https://baci-email-assets.ogabassey-ai.workers.dev/email-assets/santa-2026/`
  - `ogabassey-logo-white.png` (`320×56` @2x, displayed at `148×26` header / `125×22` footer)
  - `santa-hero-v2.gif` (`600×280`, 8 frames, serrated postage-stamp animated hero)
  - `glow-arrow-v2.gif` (`30×22` @2x, 10 frames, pulsing golden-white CTA arrow)
  - `approved-stamp-v2.png` (`176×74` @2x, displayed at `128×54`, tilted emerald `"✓ SANTA APPROVED"` seal)
  - `sticker-phone.png`, `sticker-laptop.png`, `sticker-sparkle.png`, `sticker-bnpl.png`, `sticker-shield.png` (`96×96` @2x, displayed at `44×44`–`46×46`)

---

## 4. Visual Hierarchy Rules (`Header ≠ Title ≠ Subtitle`)

Every Ogabassey campaign/marketing email and promotional hero must maintain clear vertical separation between structural tiers:

1. **Brand Header Bar (`#FFFBF3` Cream / `.dm-espresso` `#140D0B` in Dark Mode)** — Left: pure HTML/CSS `OgaBassey®` wordmark (never float transparent white PNGs on dark CSS bars, because full-inversion clients like Zoho Mail iOS invert dark bars to light gray); Right: tactile `VIP PASS • 2026` / `DEAL RESERVED • 2026` pill.
2. **Pure HTML/CSS Postage-Stamp Hero Banner (`#991B1B` / `#7F1D1D` Dashed Frame)** — Zero external images: `Big wishes.` + `Santa price tags.`, `🎅🏾` Santa stamp tile, `SANTA DEALS`, and `LIVE AI DEAL-MAKER`. Loads instantly without "Download Images" prompts.
3. **Rounded Eyebrow Sticker Pill** — Compact pill (`border-radius: 999px`) in rose (`#FFE4E6`), gold (`#F7C948`), or emerald (`#ECFDF5`) with `#1F1210` ink border.
4. **Bold Display `<h1>` Title** — `26–28px`, `font-weight: 900`, `line-height: 1.18`, `letter-spacing: -0.025em`, color `#1F1210`.
5. **Muted Cocoa Subtitle** — `15–16px`, `font-weight: 600`, `line-height: 1.5`, color `#574844` (distinct from body copy `#3B2F2D`).
6. **Dashed Postage-Stamp Ticket / Voucher Card** — `#FFFBF3` fill, `border: 2px dashed #1F1210`, key-value detail rows separated by `1px dashed #D6D3D1`, with optional tilted `approved-stamp-v2.png` seal.
7. **2×2 Collectible Sticker / Puzzle Grid** — Up to 4 colorful rounded-14px tiles (`STAMP 01`–`04`) with thick ink borders, `56×48` (`min-width: 56px; white-space: nowrap;`) comic sticker boxes so labels like `30%` never squeeze or wrap, bold title, and 1-line benefit.
8. **Tactile `#D62027` Pill CTA Button** — Rounded pill (`999px`), thick `#1F1210` ink border/shadow + `glow-arrow-v2.gif` inline arrow.
9. **Espresso Charcoal Footer Bar** (`#1A110F`) — `OgaBassey®` wordmark, tagline `"Making Smartphones Accessible and Affordable"`, `support@ogabassey.com` in `#F7C948`, store URL, and explicit `Unsubscribe` link.

---

## 5. Email-Client Rendering Contract (Gmail, Yahoo, Apple Mail, Outlook)

All marketing and transactional emails built under this design system MUST adhere strictly to these compatibility invariants:

1. **100% Table-Based Layout (`<table>`):**
   - Use `role="presentation"`, `cellpadding="0"`, `cellspacing="0"`, `border="0"`, and `mso-table-lspace: 0pt; mso-table-rspace: 0pt;`.
   - Wrap the 600px container in MSO conditional ghost tables (`<!--[if mso]>...<![endif]-->`) so Outlook Desktop does not expand past `600px`.
   - **Never** use Flexbox, CSS Grid, `position: fixed/absolute`, `<script>`, SVG `<img>`, or Lottie inside emails.
2. **Tactile Ink Borders Without Relying Solely on `box-shadow`:**
   - Gmail webmail and Outlook Classic strip `box-shadow` and fractional pixel borders (`2.5px`).
   - Always use **integer pixel asymmetric borders** (`border-top: 2px solid #1F1210; border-left: 2px solid #1F1210; border-right: 4px solid #1F1210; border-bottom: 4px solid #1F1210;`) as the universal fallback, and layer `box-shadow: 4px 4px 0 #1F1210;` on top as progressive enhancement for Apple Mail / iOS Mail / Yahoo Mail.
3. **Dark Mode & Gmail Force-Inversion Shield:**
   - Declare dual support (`<meta name="color-scheme" content="light dark">` and `<meta name="supported-color-schemes" content="light dark">`) alongside explicit `bgcolor="..."` attributes on every colored `<table>` and `<td>`.
   - Provide explicit `@media (prefers-color-scheme: dark)` AND Outlook `[data-ogsc]` / `[data-ogsb]` overrides (`santa-2026-styles.ts`) so Apple Mail, Yahoo Mail, and Outlook switch cleanly to warm cocoa dark surfaces (`#120C0A` canvas, `#1E1512` card, `#2A1C17` dashed ticket with `#F7C948` border, bright `#FF7A7F` red, `#4ADE80` green, `#FFF7EB` text, and dark-tinted puzzle sticker tiles).
   - **Gmail iOS/Android Background & White-Text Lock:** Lock dark surfaces and primary buttons against Gmail auto-inversion using solid CSS gradients (`background-image: linear-gradient(#1A110F, #1A110F)` on espresso header/footer behind `ogabassey-logo-white.png`, `linear-gradient(#D62027, #D62027)` on CTA pills behind `glow-arrow-v2.gif`, and `linear-gradient(#045736, #045736)` on emerald badges) and wrap white text inside those locked blocks with Gmail's `u + .body` blend trick (`<span class="gmail-blend-screen"><span class="gmail-blend-difference">...</span></span>`).
4. **Animated GIFs Over CSS Keyframes:**
   - Gmail and Outlook strip `@keyframes`. Use optimized looping GIFs (`santa-hero-v2.gif`, `glow-arrow-v2.gif`) where Frame 1 is complete and legible for Outlook Classic Desktop (which renders only Frame 1).
5. **Gmail 102 KB Clipping Guard:**
   - Keep rendered email HTML compact (`< 30 KB`, well below Gmail's `102 KB` truncation threshold).
6. **Responsive Mobile Stacking (`375px`+):**
   - Include `<style>` `@media only screen and (max-width: 600px)` rules with `.stack-col { display: block !important; width: 100% !important; }` so 2-up puzzle cards stack cleanly in Gmail App, Apple Mail, and Yahoo Mail.
7. **Merge Fields & Security:**
   - Supported template tokens: `{{first_name}}`, `{{full_name}}`, `{{email}}`, `{{store_name}}`, `{{wished_product}}`, `{{approved_price}}`, `{{savings_amount}}`, `{{unsubscribe_url}}`.
   - Escape every interpolated text token with `escapeHtmlText`, strip `\r`/`\n` from subjects, validate URLs with `getSafeHttpUrl` + `escapeHtmlAttribute`, and keep WCAG AA contrast (`>= 4.5:1`).
8. **Zero-Image-Download First Architecture:**
   - Core marketing and transactional emails MUST render cleanly with **zero `<img>` dependencies** (using pure HTML/CSS wordmarks, dashed postage-stamp banners, HTML sticker tiles with Unicode/typography badges, CSS stamp seals, and `border-collapse: separate` pill buttons). This prevents "Download Images" blockers on first open and avoids transparent-PNG white-on-white failures in full-inversion dark-mode apps like Zoho Mail iOS.
   - Use R2 assets only if a specific campaign explicitly embeds product photography (with styled `alt` fallback text).
9. **Inbox List View Contract (Sender, Subject, Preheader, Avatar):**
   - **Sender Name & Address:** Set cleanly in `From` (`Ogabassey <santa@ogabassey.com>`).
   - **Subject Line:** Concise, un-prefixed production subject in live campaigns (`<= 55–65` chars).
   - **Preview Text / Preheader:** Pad the hidden first `<div>` after `<body>` with `'&#847;&zwnj;&nbsp;'.repeat(40)` so inbox list snippets show ONLY the intentional `previewText` without leaking header copy.
   - **Sender Avatar (Domain Logo):** Controlled outside the HTML via **BIMI** (`default._bimi.ogabassey.com` + DMARC enforcement), **Zoho Mail Organization Profile**, and **Apple Business Connect**.
