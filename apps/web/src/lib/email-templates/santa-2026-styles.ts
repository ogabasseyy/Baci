const DARK_MODE_RULES = [
  ['.dm-canvas', 'background-color: #120C0A !important;'],
  [
    '.dm-card',
    'background-color: #1E1512 !important; border-color: #5C443B !important; border-right-color: #F7C948 !important; border-bottom-color: #F7C948 !important; box-shadow: 5px 5px 0 #D62027 !important;',
  ],
  ['.dm-content', 'background-color: #1E1512 !important;'],
  [
    '.dm-espresso',
    'background-color: #140D0B !important; border-color: #3D2B24 !important;',
  ],
  [
    '.dm-hero',
    'background-color: #5C1418 !important; background-image: linear-gradient(#5C1418, #5C1418) !important; border-color: #3D2B24 !important;',
  ],
  [
    '.dm-hero-inner',
    'background-color: #450E12 !important; background-image: linear-gradient(#450E12, #450E12) !important; border-color: #F7C948 !important;',
  ],
  [
    '.dm-approved-seal',
    'background-color: #064E3B !important; border-color: #34D399 !important; color: #A7F3D0 !important;',
  ],
  [
    '.dm-santa-tile',
    'background-color: #2B1214 !important; border-color: #F7C948 !important; box-shadow: 3px 3px 0 #F7C948 !important;',
  ],
  [
    '.dm-ai-pill',
    'background-color: #064E3B !important; border-color: #34D399 !important; color: #A7F3D0 !important;',
  ],
  ['.dm-text', 'color: #FFF7EB !important;'],
  ['.dm-subtext', 'color: #E7DDD6 !important;'],
  ['.dm-muted', 'color: #C4B5AD !important;'],
  [
    '.dm-ticket',
    'background-color: #2A1C17 !important; border-color: #F7C948 !important;',
  ],
  ['.dm-ticket-cell', 'background-color: #2A1C17 !important;'],
  ['.dm-ticket-row', 'border-bottom-color: #574037 !important;'],
  ['.dm-red', 'color: #FF7A7F !important;'],
  ['.dm-green', 'color: #4ADE80 !important;'],
  ['.dm-gold', 'color: #F7C948 !important;'],
  [
    '.dm-pill-rose',
    'background-color: #4C1D24 !important; border-color: #FB7185 !important; box-shadow: 2px 2px 0 #FB7185 !important;',
  ],
  ['.dm-pill-rose span', 'color: #FFE4E6 !important;'],
  [
    '.dm-pill-gold',
    'background-color: #F7C948 !important; border-color: #D62027 !important; box-shadow: 2px 2px 0 #D62027 !important;',
  ],
  ['.dm-pill-gold span', 'color: #1F1210 !important;'],
  [
    '.dm-pill-emerald',
    'background-color: #064E3B !important; border-color: #34D399 !important; box-shadow: 2px 2px 0 #34D399 !important;',
  ],
  ['.dm-pill-emerald span', 'color: #A7F3D0 !important;'],
  [
    '.dm-tile-rose',
    'background-color: #2D181B !important; border-color: #FB7185 !important; box-shadow: 3px 3px 0 #FB7185 !important;',
  ],
  [
    '.dm-tile-mint',
    'background-color: #122921 !important; border-color: #34D399 !important; box-shadow: 3px 3px 0 #34D399 !important;',
  ],
  [
    '.dm-tile-lemon',
    'background-color: #2C2312 !important; border-color: #F7C948 !important; box-shadow: 3px 3px 0 #F7C948 !important;',
  ],
  [
    '.dm-tile-sky',
    'background-color: #122436 !important; border-color: #38BDF8 !important; box-shadow: 3px 3px 0 #38BDF8 !important;',
  ],
  [
    '.dm-tile-indigo',
    'background-color: #1B2038 !important; border-color: #818CF8 !important; box-shadow: 3px 3px 0 #818CF8 !important;',
  ],
  ['.dm-tile-code-rose', 'color: #FDA4AF !important;'],
  ['.dm-tile-code-mint', 'color: #6EE7B7 !important;'],
  ['.dm-tile-code-lemon', 'color: #FDE047 !important;'],
  ['.dm-tile-code-sky', 'color: #7DD3FC !important;'],
  ['.dm-tile-code-indigo', 'color: #A5B4FC !important;'],
  [
    '.dm-glyph-phone',
    'background-color: #4A1922 !important; border-color: #FB7185 !important; box-shadow: 2px 2px 0 #FB7185 !important;',
  ],
  [
    '.dm-glyph-laptop',
    'background-color: #0E3A2D !important; border-color: #34D399 !important; box-shadow: 2px 2px 0 #34D399 !important;',
  ],
  [
    '.dm-glyph-sparkle',
    'background-color: #140D0B !important; border-color: #F7C948 !important; box-shadow: 2px 2px 0 #F7C948 !important;',
  ],
  [
    '.dm-glyph-bnpl',
    'background-color: #102A3F !important; border-color: #38BDF8 !important; box-shadow: 2px 2px 0 #38BDF8 !important;',
  ],
  ['.dm-glyph-bnpl span', 'color: #F7C948 !important;'],
  [
    '.dm-glyph-shield',
    'background-color: #232A4F !important; border-color: #818CF8 !important; box-shadow: 2px 2px 0 #818CF8 !important;',
  ],
  [
    '.dm-cta',
    'background-color: #D62027 !important; border-color: #F7C948 !important; box-shadow: 4px 4px 0 #F7C948 !important;',
  ],
] as const;

const COMPACT_RULES = DARK_MODE_RULES.map(([sel, css]) => [
  sel,
  css
    .replace(/:\s+/g, ':')
    .replace(/;\s+/g, ';')
    .replace(/\s+!important/g, '!important'),
]);

const PREFERS_DARK_BLOCK = COMPACT_RULES.map(
  ([sel, css]) => `${sel}{${css}}`
).join('');

const OUTLOOK_DARK_BLOCK = COMPACT_RULES.map(
  ([sel, css]) => `[data-ogsc] ${sel},[data-ogsb] ${sel}{${css}}`
).join('');

export const SANTA_EMAIL_HEAD_STYLES = `    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    u + .body .gmail-blend-screen { background: #000000; mix-blend-mode: screen; }
    u + .body .gmail-blend-difference { background: #000000; mix-blend-mode: difference; }
    @media only screen and (max-width: 600px) {
      .outer-pad { padding: 10px !important; }
      .email-container { width: 100% !important; max-width: 100% !important; border-radius: 14px !important; table-layout: fixed !important; }
      .content-pad { padding: 22px 16px !important; }
      .header-pad { padding: 14px 16px !important; }
      .stack-col { display: block !important; width: 100% !important; box-sizing: border-box !important; padding: 0 0 12px 0 !important; }
      .dm-hero,.hero-pad{padding:9px!important}
      .hero-heading{font-size:20px!important}
      .dm-santa-tile{width:60px!important;min-width:60px!important;height:60px!important}
      .dm-santa-tile span{font-size:36px!important;line-height:56px!important}
      .dm-ai-pill{padding:4px!important;letter-spacing:0!important}
      .hero-title { font-size: 23px !important; }

    }
    @media (prefers-color-scheme: dark) {
${PREFERS_DARK_BLOCK}
    }
${OUTLOOK_DARK_BLOCK}`;
