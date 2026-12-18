import { createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { connectionStyles } from '../../src/lib/builder-connector/connection-design.ts';
import { directoryClients } from '../../src/lib/builder-connector/directory-clients.ts';
import { renderConsentPage } from './consent-page.ts';
import type { ConsentState } from './linking.ts';
import { localCodexCallback, museBuilderClient } from './pilot-policy.ts';

const styleHash = createHash('sha256')
  .update(connectionStyles)
  .digest('base64');

export function writeConsentPage(
  res: ServerResponse,
  state: ConsentState,
  action: string,
  redirectUri: unknown
) {
  const callback =
    typeof redirectUri === 'string' ? new URL(redirectUri) : null;
  const local = redirectUri === localCodexCallback;
  const target = local
    ? ` ${localCodexCallback}`
    : callback?.protocol === 'https:'
      ? ` ${callback.origin}`
      : '';
  // The stable ChatGPT callback redirects dashboard scans to the OpenAI
  // review portal. Chromium checks form-action again on that redirect.
  // Redirect matching ignores the path, so the whole platform.openai.com
  // origin is trusted after a redirect. Direct form targets retain the path.
  const reviewHop =
    redirectUri === 'https://chatgpt.com/connector_platform_oauth_redirect'
      ? ' https://platform.openai.com/apps-manage/oauth'
      : '';
  res.setHeader(
    'content-security-policy',
    `default-src 'none'; style-src 'sha256-${styleHash}'; form-action 'self'${target}${reviewHop}; frame-ancestors 'none'; base-uri 'none'`
  );
  // Preserve the POST Origin while keeping the interaction path out of Referer.
  res.setHeader('referrer-policy', 'strict-origin');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(
    renderConsentPage(
      state,
      action,
      local
        ? 'local Codex'
        : museBuilderClient.callbacks.some((uri) => uri === redirectUri)
          ? 'Muse'
          : (directoryClients().find((client) =>
              client.callbacks.some((uri) => uri === redirectUri)
            )?.name ?? 'ChatGPT')
    )
  );
}
