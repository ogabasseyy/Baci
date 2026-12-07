import { compactStorefrontLcpCss } from './compact-storefront-lcp-css';
import { STOREFRONT_PDP_SEMANTIC_CSS } from './storefront-pdp-semantic-css';

const SEMANTIC_CSS = compactStorefrontLcpCss(STOREFRONT_PDP_SEMANTIC_CSS);

/** Ship the semantic styles with the server-rendered product details. */
export function StorefrontPdpSemanticStyle() {
  return (
    <style href="storefront-pdp-semantic" precedence="high">
      {SEMANTIC_CSS}
    </style>
  );
}
