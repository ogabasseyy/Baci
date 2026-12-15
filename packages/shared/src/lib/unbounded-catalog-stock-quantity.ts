/**
 * JSON-safe finite quantity cap used at public and cart boundaries when an
 * active product, variant, or condition offer is unbounded (`unmanaged` or
 * `tracked_unlimited`, e.g. `continue` / `serialized_then_unlimited`).
 *
 * Avoids leaking `Number.POSITIVE_INFINITY` (which `JSON.stringify` coerces to
 * `null` across `localStorage` and RSC/API payloads) while `publicQuantity`
 * remains `null` so feeds, structured data, and public stock summaries never
 * advertise a fabricated unit count.
 */
export const UNBOUNDED_CATALOG_STOCK_QUANTITY = 9999;
