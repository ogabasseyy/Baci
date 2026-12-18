import {
  connectionStyles,
  shopPaths,
} from '../../src/lib/builder-connector/connection-design.ts';
import { escapeHtml } from '../../src/lib/sanitize-core.ts';
import type { ConsentState } from './linking.ts';

export function renderConsentPage(
  state: ConsentState,
  action: string,
  client: 'ChatGPT' | 'Muse' | 'Antigravity' | 'local Codex' = 'ChatGPT'
) {
  const store = state.ownedMerchantId && state.merchantName?.trim();
  // Escape for HTML text, preserving the visible spelling of names like A & B.
  const name = store
    ? store
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
    : 'your store';
  const target = state.ownedMerchantId ? 'store' : 'account';
  const write = state.requestedScopes.includes('storefront.write');
  const publish = state.requestedScopes.includes('storefront.publish');
  const renewal = state.existingStoreOnly || state.offlineAccess;
  // An owned ID may only be a placeholder. Provisioning checks eligibility.
  const create = !state.existingStoreOnly && write;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Connect to ${client} · Baci</title><style>${connectionStyles}</style></head>
<body class="baci-connect"><main class="baci-card">
<div class="baci-brand">Baci</div>
<svg class="baci-shop" aria-hidden="true" viewBox="0 0 180 120">${shopPaths.map(([fill, d]) => `<path fill="${fill}" d="${d}"/>`).join('')}</svg>
<h1>Connect Baci to ${client}?</h1>
${store ? `<div class="store-label">Store · <bdi>${name}</bdi></div>` : ''}
<p>${client} can ${write ? 'view and edit' : 'view'} your private storefront drafts${publish ? ' and request publication' : ''}.</p>
<p class="note">${renewal ? `${client} can renew access automatically. ` : ''}You approve publishing separately in Baci.</p>
<form method="post" action="${escapeHtml(action)}"><input type="hidden" name="csrf" value="${escapeHtml(state.csrf)}">
${create ? `<label><input type="checkbox" name="create" value="yes"> Let ${client} create a private store if I don’t have one yet</label>` : ''}
<button type="submit" name="decision" value="approve">Connect ${target}</button>
<button type="submit" name="decision" value="deny">Cancel</button>
</form></main></body></html>`;
}
