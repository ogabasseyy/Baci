import { OGABASSEY_PDP_PRIMARY_IMAGE_SIZES } from '../config/product-media';
import { OGABASSEY_CDN_ORIGIN } from '../config/storefront-origins';

// Only these measured square or portrait assets fit the compact height.
// Leave replacement photos and every other product at full gallery width.
const compactHeroes = new Map([
  [
    '5354c231-ae56-426b-8414-01ebf2c14e70',
    'core-assets/products/samsung-galaxy-s10-plus-prism-blue.png',
  ],
  [
    '732ccca2-1ea1-4e0a-ab0e-d647f48c9450',
    'core-assets/products/gaming/playstation-5-pro-2tb-generated.avif',
  ],
  [
    '755ea28a-5901-4cb4-8cde-76f2c393ba45',
    'core-assets/products/iphone-xs-max-white.avif',
  ],
  [
    '79f461fa-0439-4122-9f04-3a30e3bce96e',
    'core-assets/products/samsung-galaxy-s23-ultra-green.avif',
  ],
  [
    '967242c8-41aa-4657-8fbe-5d3c0bb6a88b',
    'core-assets/products/samsung-galaxy-s10-prism-white.png',
  ],
  [
    '9c4950b3-13a4-4112-8abc-1ecb1953cd3d',
    'core-assets/products/samsung-galaxy-z-fold-3-phantom-black.avif',
  ],
  [
    '9f6199d9-db47-4c54-bffd-76a61007e125',
    'core-assets/products/redmi-note-17-pro-max-5g-stealth-black.webp',
  ],
  [
    'b68350f2-21d5-4914-b7e5-5c32aa203684',
    'core-assets/products/iphone-16e-white-20261003.avif',
  ],
  [
    'c637e402-1589-43f8-81b3-cd4647d53abd',
    'core-assets/products/google/pixel11-series/google-pixel-11-pro-obsidian.jpg',
  ],
  [
    'c73e109c-bb26-407b-a9a3-096f3909423a',
    'core-assets/products/migrated/tecno-camon-slim-cn6c-20261110-1955251c518f.jpg',
  ],
  [
    'e168c606-d502-4f51-b997-a1f7638a820c',
    'core-assets/products/feed/infinix/hot70-night-pulse.jpg',
  ],
  [
    'ef54a3c2-23ff-4c97-b6ca-30eeb85ccbae',
    'core-assets/products/iphone-14-pro-silver.avif',
  ],
  [
    'f990c173-1279-4429-b4bb-9e5dc8b29150',
    'core-assets/products/iphone-8-product-red.avif',
  ],
  [
    'ff108e65-c3b2-438e-9b0c-56957272359f',
    'core-assets/products/migrated/camon50-cn5-20261110-923d5f6e8e45.jpg',
  ],
]);

export function isCompactOffer(productId: string) {
  return compactHeroes.has(productId);
}

export function compactImageSizes(productId: string | undefined, src: string) {
  const path = productId && compactHeroes.get(productId);
  if (!path || src !== `${OGABASSEY_CDN_ORIGIN}/${path}`) {
    return OGABASSEY_PDP_PRIMARY_IMAGE_SIZES;
  }
  // Match the frame height minus its 3.5rem vertical padding. The short
  // viewport frame caps at 11rem. Keep the original tablet/desktop hints.
  return (
    '(max-width: 767.98px) and (max-height: 790px) 120px, ' +
    '(max-width: 767.98px) clamp(144px, calc(26svh - 56px), 216px), ' +
    OGABASSEY_PDP_PRIMARY_IMAGE_SIZES
  );
}
