// Both the standalone OAuth service and Next render this static artwork.
// Keep this file dependency-free and the hashed stylesheet free of user data.
export const shopPaths = [
  ['#e7e2ff', 'M28 76a48 38 0 1 0 96 0a48 38 0 1 0 -96 0'],
  [
    '#ffb949',
    'M26 22q0 12 11 12q-11 0-11 12q0-12-11-12q11 0 11-12M161 78q0 9 9 9q-9 0-9 9q0-9-9-9q9 0 9-9',
  ],
  [
    '#9182fb',
    'M14 73a3 3 0 1 0 6 0a3 3 0 1 0-6 0M93 10a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  ],
  ['#302565', 'M40 52h88v44q0 9-9 9H49q-9 0-9-9Z'],
  ['#fffaf0', 'M44 54h80v40q0 7-7 7H51q-7 0-7-7Z'],
  [
    '#302565',
    'M44 31q2-5 8-5h63q6 0 8 5l13 23q0 19-19 15q-5-1-8-5q-12 12-25 0q-13 12-25 0q-3 4-8 5q-19 4-19-15Z',
  ],
  [
    '#7661ef',
    'M48 32h14l-5 23c0 14-21 14-21 0ZM78 32h12l5 23c0 14-22 14-22 0ZM106 32h14l12 23c0 14-21 14-21 0Z',
  ],
  [
    '#ffdf91',
    'M62 32h16l-5 23c0 13-16 13-16 0ZM90 32h16l5 23c0 13-16 13-16 0Z',
  ],
  [
    '#302565',
    'M63 78a3 4 0 1 0 6 0a3 4 0 1 0-6 0M99 78a3 4 0 1 0 6 0a3 4 0 1 0-6 0M75 83q9 9 18 0q-9 16-18 0',
  ],
  [
    '#ffab97',
    'M53 85a5 3 0 1 0 10 0a5 3 0 1 0-10 0M105 85a5 3 0 1 0 10 0a5 3 0 1 0-10 0',
  ],
  ['#302565', 'M120 28a25 22 0 1 1 22 22l-15 6 3-10q-10-6-10-18'],
  ['#83e7cc', 'M124 28a21 18 0 1 1 18 18l-9 4 2-6q-11-6-11-16'],
  [
    '#302565',
    'M133 28a3 3 0 1 0 6 0a3 3 0 1 0-6 0M142 28a3 3 0 1 0 6 0a3 3 0 1 0-6 0M151 28a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  ],
] as const;

export const connectionStyles = `
.baci-connect,.baci-connect *{box-sizing:border-box}
.baci-connect{display:grid;place-items:center;min-height:100vh;min-height:100svh;margin:0;padding:clamp(12px,4vw,36px);background:radial-gradient(#dcd8f1 .9px,transparent 1px) 0 0/20px 20px,#f6f5ff;color:#241c54;font:400 16px/1.48 system-ui,sans-serif;color-scheme:light}
.baci-card{width:min(100%,440px);min-width:0;text-align:center;border:1px solid #e5e1f6;border-radius:30px;padding:26px clamp(18px,6vw,38px) 18px;background:white;box-shadow:0 18px 55px #3426680f,0 4px 10px #34266805;overflow-wrap:anywhere}
.baci-brand{display:flex;justify-content:center;align-items:center;gap:5px;font-size:23px;font-weight:800;letter-spacing:-1px}
.baci-shop{display:block;margin:14px auto 8px;width:158px;max-width:65%}
.baci-card h1{font:750 clamp(26px,6vw,32px)/1.12 system-ui,sans-serif;margin:14px 0 12px;letter-spacing:-.045em;text-wrap:balance;color:#221a4b}
.baci-card .store-label{display:inline-block;max-width:100%;padding:6px 14px;background:#f1eeff;color:#48368e;border-radius:16px;font-weight:650;font-size:14px;margin:2px 0 6px}
.baci-card p{font:inherit;margin:10px 0;color:#514d67;text-wrap:pretty}
.baci-card .note{font-size:14px;color:#615b76;margin:12px 0 18px}
.baci-card label{display:block;text-align:left;margin-top:18px;font-weight:600;font-size:14px}
.baci-card input:not([type=hidden],[type=checkbox]){display:block;width:100%;font:400 16px/1.4 system-ui,sans-serif;margin:6px 0 12px;padding:13px;border:1px solid #aea7c9;border-radius:13px;background:#fff;color:#211945}
.baci-card button{font:600 15px/1.3 system-ui,sans-serif;cursor:pointer;min-height:44px;border:0;background:transparent;padding:10px 8px;color:#493899;border-radius:12px}
.baci-card button:hover{text-decoration:underline}
.baci-card button[value=approve],.baci-card button.primary{display:block;width:100%;background:#392981;color:white;padding:16px 10px;font-size:16px;margin:18px 0 6px;border-radius:15px;box-shadow:0 3px 0 #271c58}
.baci-card button[value=approve]:hover,.baci-card button.primary:hover{background:#503abd;text-decoration:none}
.baci-card button:active{transform:translateY(2px)}
.baci-card :focus-visible{outline:3px solid #6042de;outline-offset:3px}
.baci-card [role=alert]{color:#aa1641}
.baci-card .choices{display:flex;justify-content:center;flex-wrap:wrap;gap:0 8px}
@media(max-height:660px){.baci-card{padding-block:14px}.baci-shop{width:102px;margin-block:6px}.baci-connect{padding-block:10px}}
@media(prefers-reduced-motion:no-preference){.baci-shop{animation:baci-welcome .52s ease-out}@keyframes baci-welcome{0%{transform:scale(.9) rotate(-6deg)}65%{transform:scale(1.04) rotate(2deg)}}}
`;
