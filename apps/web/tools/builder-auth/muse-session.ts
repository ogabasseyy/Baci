import type Provider from 'oidc-provider';
import { museBuilderClient } from './pilot-policy.ts';

const isSessionCookie = (pair: string) =>
  /^_session(?:\.sig)?=/.test(pair.trimStart());

// Each isolated client explicitly authenticates its owner. Reusing the browser's provider
// session can trigger RP logout on account change and revoke unrelated grants.
// Keep the signed interaction and resume cookies and the server-side session.
export function isolateMuseSession(
  provider: Provider,
  partners: ReadonlySet<string> = new Set()
) {
  provider.use(async (ctx, next) => {
    const resume = /^\/auth\/([A-Za-z0-9_-]{43})$/.exec(ctx.path);
    if (
      resume &&
      ctx.cookies.get('_interaction_resume', { signed: true }) !== resume[1]
    )
      return next();
    const client = resume?.[1]
      ? (await provider.Interaction.find(resume[1]))?.params.client_id
      : ctx.path === '/auth'
        ? ctx.query.client_id
        : undefined;
    if (
      client !== museBuilderClient.id &&
      !(typeof client === 'string' && partners.has(client))
    )
      return next();

    if (ctx.req.headers.cookie) {
      ctx.req.headers.cookie = ctx.req.headers.cookie
        .split(';')
        .filter((pair) => !isSessionCookie(pair))
        .join(';');
    }
    try {
      await next();
    } finally {
      const cookies = ctx.res.getHeader('set-cookie');
      if (cookies) {
        const keep = (
          Array.isArray(cookies) ? cookies : [String(cookies)]
        ).filter((pair) => !isSessionCookie(pair));
        if (keep.length) ctx.res.setHeader('set-cookie', keep);
        else ctx.res.removeHeader('set-cookie');
      }
    }
  });
}
