const PREVIEW_UUID_SUBDOMAIN_RE = /^p-([0-9a-f]{32})-[a-z0-9][a-z0-9-]*$/;

export function extractPreviewMerchantUuid(
  previewSubdomain: string
): string | null {
  const match = PREVIEW_UUID_SUBDOMAIN_RE.exec(previewSubdomain);
  if (!match?.[1]) return null;
  const hex = match[1];
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
