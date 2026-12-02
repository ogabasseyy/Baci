/**
 * Playful inline SVG line-art doodles for the invoice/receipt hero banner,
 * keyed by Baci's merchant `business_type` values. Uses `currentColor` so it
 * automatically adapts to any merchant's brand color and contrast foreground.
 */

const ELECTRONICS_DOODLE = `
  <g transform="translate(8 6) rotate(-10)">
    <rect x="0" y="0" width="26" height="44" rx="5" />
    <line x1="9" y1="5" x2="17" y2="5" />
    <circle cx="13" cy="37" r="2" fill="currentColor" stroke="none" />
  </g>
  <g transform="translate(54 14) rotate(8)">
    <path d="M4 22a16 16 0 0 1 32 0" />
    <rect x="1" y="21" width="7" height="13" rx="3.5" />
    <rect x="32" y="21" width="7" height="13" rx="3.5" />
  </g>
  <g transform="translate(110 8) rotate(-6)">
    <rect x="4" y="2" width="38" height="24" rx="3" />
    <path d="M0 30h46l-3 5H3z" />
  </g>
  <path d="M42 54l4-10h-5l6-12-3 9h5z" />
  <path d="M168 18l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" />`;

const FASHION_DOODLE = `
  <g transform="translate(8 10) rotate(-8)">
    <path d="M14 4l6 4 6-4 10 8-5 8-5-3v21H14V17l-5 3-5-8z" />
  </g>
  <g transform="translate(64 12) rotate(7)">
    <path d="M18 4a4 4 0 1 1 6 3.4V10l16 10H2l16-10V7.4" />
  </g>
  <g transform="translate(118 8) rotate(-5)">
    <rect x="4" y="14" width="28" height="26" rx="4" />
    <path d="M11 14v-4a7 7 0 0 1 14 0v4" />
  </g>
  <path d="M164 20l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" />`;

const FOOD_DOODLE = `
  <g transform="translate(6 12) rotate(-8)">
    <path d="M4 24a18 18 0 0 1 36 0z" />
    <line x1="2" y1="28" x2="42" y2="28" />
    <circle cx="22" cy="4" r="2.5" />
  </g>
  <g transform="translate(64 10) rotate(8)">
    <path d="M4 12h24v16a10 10 0 0 1-10 10h-4A10 10 0 0 1 4 28z" />
    <path d="M28 16h5a5 5 0 0 1 0 10h-5" />
    <path d="M10 4c0 3 2 3 2 6M18 4c0 3 2 3 2 6" />
  </g>
  <g transform="translate(116 10) rotate(-6)">
    <path d="M6 4v14a6 6 0 0 0 6 6v16M12 4v10M18 4v14a6 6 0 0 1-6 6" />
    <path d="M30 4v36M30 4c5 3 7 9 7 15h-7" />
  </g>
  <path d="M168 18l3 6 6 3-6 3-3 6-3-6-6-3 6-3z" />`;

const BEAUTY_DOODLE = `
  <g transform="translate(10 10) rotate(-8)">
    <rect x="10" y="2" width="12" height="6" rx="2" />
    <rect x="4" y="12" width="24" height="28" rx="6" />
    <line x1="16" y1="8" x2="16" y2="12" />
  </g>
  <g transform="translate(60 10) rotate(8)">
    <ellipse cx="16" cy="15" rx="12" ry="14" />
    <line x1="16" y1="29" x2="16" y2="44" />
    <line x1="11" y1="44" x2="21" y2="44" />
  </g>
  <g transform="translate(112 10) rotate(-6)">
    <path d="M16 4l4 10 10 4-10 4-4 10-4-10-10-4 10-4z" />
  </g>
  <path d="M160 18l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" />`;

const HAIR_DOODLE = `
  <g transform="translate(8 12) rotate(-10)">
    <rect x="2" y="6" width="38" height="10" rx="4" />
    <line x1="8" y1="16" x2="8" y2="28" />
    <line x1="14" y1="16" x2="14" y2="28" />
    <line x1="20" y1="16" x2="20" y2="28" />
    <line x1="26" y1="16" x2="26" y2="28" />
    <line x1="32" y1="16" x2="32" y2="28" />
  </g>
  <g transform="translate(66 12) rotate(8)">
    <path d="M4 8c8 0 8 10 16 10s8-10 16-10M4 22c8 0 8 10 16 10s8-10 16-10" />
  </g>
  <g transform="translate(122 10)">
    <path d="M14 4l3 9 9 3-9 3-3 9-3-9-9-3 9-3z" />
  </g>`;

const HOME_DOODLE = `
  <g transform="translate(10 8) rotate(-6)">
    <path d="M8 4h18l6 16H2z" />
    <line x1="17" y1="20" x2="17" y2="38" />
    <line x1="9" y1="38" x2="25" y2="38" />
  </g>
  <g transform="translate(62 12) rotate(6)">
    <path d="M6 16V8a4 4 0 0 1 4-4h16a4 4 0 0 1 4 4v8" />
    <rect x="2" y="16" width="32" height="14" rx="4" />
    <line x1="6" y1="30" x2="6" y2="36" />
    <line x1="30" y1="30" x2="30" y2="36" />
  </g>
  <g transform="translate(116 10) rotate(-6)">
    <path d="M16 36V18M16 24c-8 0-12-6-10-14 8-2 14 2 14 10M16 20c8 0 12-6 10-14-8-2-14 2-14 10" />
  </g>`;

const HANDMADE_DOODLE = `
  <g transform="translate(10 10) rotate(-8)">
    <path d="M18 4a16 16 0 1 0 16 16c0-3-2-4-4-4h-3a3 3 0 0 1-3-3c0-5-2-9-6-9z" />
    <circle cx="11" cy="14" r="2" fill="currentColor" stroke="none" />
    <circle cx="17" cy="10" r="2" fill="currentColor" stroke="none" />
    <circle cx="11" cy="22" r="2" fill="currentColor" stroke="none" />
  </g>
  <g transform="translate(66 10) rotate(8)">
    <path d="M18 32s-14-8-14-18a8 8 0 0 1 14-5 8 8 0 0 1 14 5c0 10-14 18-14 18z" />
  </g>
  <path d="M126 14l4 9 9 4-9 4-4 9-4-9-9-4 9-4z" />`;

const PHARMA_DOODLE = `
  <g transform="translate(10 12) rotate(-25)">
    <rect x="0" y="6" width="34" height="16" rx="8" />
    <line x1="17" y1="6" x2="17" y2="22" />
  </g>
  <g transform="translate(66 10) rotate(6)">
    <path d="M12 4h10v10h10v10H22v10H12V24H2V14h10z" />
  </g>
  <g transform="translate(120 12) rotate(-6)">
    <path d="M16 30s-12-7-12-16a7 7 0 0 1 12-4.5A7 7 0 0 1 28 14c0 9-12 16-12 16z" />
  </g>`;

const DEFAULT_DOODLE = `
  <g transform="translate(10 8) rotate(-8)">
    <rect x="4" y="14" width="28" height="26" rx="4" />
    <path d="M11 14v-4a7 7 0 0 1 14 0v4" />
  </g>
  <g transform="translate(62 10) rotate(7)">
    <rect x="4" y="14" width="30" height="22" rx="4" />
    <line x1="4" y1="22" x2="34" y2="22" />
    <line x1="19" y1="14" x2="19" y2="36" />
    <path d="M19 14c-4-7-11-6-10-1s10 1 10 1zm0 0c4-7 11-6 10-1s-10 1-10 1z" />
  </g>
  <path d="M124 14l4 9 9 4-9 4-4 9-4-9-9-4 9-4z" />`;

const INDUSTRY_DOODLES: Record<string, string> = {
  electronics: ELECTRONICS_DOODLE,
  fashion: FASHION_DOODLE,
  'food-beverage': FOOD_DOODLE,
  'health-beauty': BEAUTY_DOODLE,
  'hair-extensions': HAIR_DOODLE,
  'home-goods': HOME_DOODLE,
  handmade: HANDMADE_DOODLE,
  pharmaceuticals: PHARMA_DOODLE,
};

export function renderReceiptIndustryIllustration(
  businessType: string | null | undefined
): string {
  const key = (businessType ?? '').trim().toLowerCase();
  const body = INDUSTRY_DOODLES[key] ?? DEFAULT_DOODLE;
  return `<div class="header-doodle" aria-hidden="true"><svg viewBox="0 0 190 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${body}</svg></div>`;
}
