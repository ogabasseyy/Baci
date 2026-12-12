import type { NextRequest, NextResponse } from 'next/server';
import {
  resolveStorefrontPdpCanonicalRedirect,
  resolveStorefrontPdpHardNotFound,
  type StorefrontPdpCanonicalRedirectResolution,
} from '@/lib/proxy/pdp-preflight';
export type StorefrontPreflightParams = {
  request: NextRequest;
  pathname: string;
  hostname: string;
  userAgent: string;
  merchantIdentifier: string;
  homePathPrefix?: string;
  pendingCanonical?: Promise<
    StorefrontPdpCanonicalRedirectResolution | undefined
  >;
  onPdpConfirmedLive?: () => void;
};

export async function resolveProductPreflight({
  request,
  pathname,
  hostname,
  userAgent,
  merchantIdentifier,
  homePathPrefix,
  pendingCanonical,
  onPdpConfirmedLive,
}: StorefrontPreflightParams): Promise<NextResponse | null> {
  const canonical =
    (await pendingCanonical) ??
    (await resolveStorefrontPdpCanonicalRedirect(
      request,
      pathname,
      hostname,
      merchantIdentifier,
      homePathPrefix
    ));
  if (canonical.response) return canonical.response;
  if (canonical.skipHardNotFound) {
    onPdpConfirmedLive?.();
    return null;
  }

  return resolveStorefrontPdpHardNotFound(
    request,
    pathname,
    hostname,
    userAgent,
    merchantIdentifier,
    onPdpConfirmedLive
  );
}
