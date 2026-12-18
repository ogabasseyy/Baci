export type ChatwootWidgetConfig = {
  platformOrigin: string;
  storefrontOrigin: string;
  websiteToken: string;
  storeSlug: string;
  checkoutEnabled?: boolean;
  oxygenHostedOrigins?: readonly string[];
  oxygenSelfieOrigins?: readonly string[];
};

function isExactHttpsOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.origin === value &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

/**
 * Returns a canonical tenant configuration key when `config` satisfies origin
 * and token constraints, or an empty string otherwise.
 */
export function getChatwootWidgetConfigKey(
  config: ChatwootWidgetConfig | null
): string {
  if (
    !config ||
    !isExactHttpsOrigin(config.platformOrigin) ||
    !isExactHttpsOrigin(config.storefrontOrigin) ||
    !/^[A-Za-z0-9_-]{16,128}$/.test(config.websiteToken) ||
    config.storeSlug.length === 0
  ) {
    return '';
  }
  return `${config.platformOrigin}|${config.storefrontOrigin}|${config.websiteToken}`;
}
