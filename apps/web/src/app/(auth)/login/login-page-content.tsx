import LoginClient from '@/app/(auth)/login/login-client';
import {
  DEFAULT_AUTH_REDIRECT_PATH,
  sanitizeRelativeRedirectPath,
} from '@/lib/auth-redirect';
import {
  BUILDER_PILOT_MCP_HOST,
  BUILDER_PILOT_MCP_ORIGIN,
} from '@/lib/builder-connector/resource';
import { getFirstSearchParam } from '@/lib/search-params';
import { experiencePreviewPageInput } from '@/schemas/experience-preview';
import { PilotLoginClient } from './pilot-login-client';

export type LoginPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const previewPath = '/builder/experience/preview';

function pilotPreviewReturn(raw: string | undefined) {
  if (!raw?.startsWith(`${previewPath}?`)) return previewPath;
  const url = new URL(raw, BUILDER_PILOT_MCP_ORIGIN);
  if (
    url.pathname !== previewPath ||
    url.hash ||
    new Set(url.searchParams.keys()).size !== url.searchParams.size
  ) {
    return previewPath;
  }
  // ChatGPT appends this attribution when opening a preview from chat.
  // Check for duplicates first and keep strict validation for every other key.
  url.searchParams.delete('utm_source', 'chatgpt.com');
  const params = experiencePreviewPageInput
    .strict()
    .safeParse(Object.fromEntries(url.searchParams));
  if (!params.success) return previewPath;
  const query = new URLSearchParams({
    merchant: params.data.merchant,
    build: params.data.build,
    ...(params.data.routeId ? { routeId: params.data.routeId } : {}),
  });
  return `${previewPath}?${query}`;
}

export async function LoginPageContent({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  if (
    process.env.BUILDER_PRIVATE_PILOT === '1' &&
    process.env.NEXT_PUBLIC_ROOT_DOMAIN === BUILDER_PILOT_MCP_HOST
  ) {
    return (
      <PilotLoginClient
        redirectTo={pilotPreviewReturn(getFirstSearchParam(params.redirect))}
      />
    );
  }
  const defaultEmail = getFirstSearchParam(params.email) ?? '';
  const redirectTo = sanitizeRelativeRedirectPath(
    getFirstSearchParam(params.redirect) ??
      getFirstSearchParam(params.redirectTo),
    DEFAULT_AUTH_REDIRECT_PATH
  );

  return <LoginClient defaultEmail={defaultEmail} redirectTo={redirectTo} />;
}
