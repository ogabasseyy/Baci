export const CART_PROBE_REQUEST_HEADER = 'x-baci-cart-probe';
export const CART_PROBE_VERSION_V1 = '1';
export const CART_PROBE_VERSION_V2 = '2';

export const CART_PROBE_STATE_HEADER = 'X-Baci-Cart-State';
export const CART_BOOTSTRAP_STATE_PRESERVED = 'preserved';
export const CART_PROBE_STATE_BOOTSTRAP = 'bootstrap';

export type CartProbeState = typeof CART_PROBE_STATE_BOOTSTRAP;
