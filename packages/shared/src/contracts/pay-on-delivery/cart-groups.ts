export type PayOnDeliveryCheckoutGroup = 'pod' | 'prepaid' | 'all';

export interface PayOnDeliveryCartItemLike {
  id?: string;
  product_id?: string;
  productId?: string;
}

export interface PartitionedPayOnDeliveryCart<T> {
  mode: 'single' | 'split';
  podItems: T[];
  prepaidItems: T[];
}

export function normalizePayOnDeliveryCheckoutGroup(
  value: string | null | undefined
): PayOnDeliveryCheckoutGroup {
  if (!value) return 'all';
  const normalized = value.trim().toLowerCase();
  if (normalized === 'pod' || normalized === 'prepaid') {
    return normalized;
  }
  return 'all';
}

export function resolveCartItemProductId(
  item: PayOnDeliveryCartItemLike
): string {
  const raw = item.product_id ?? item.productId ?? item.id;
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

/**
 * Returns true only when `eligibility` succeeded (not `POD_CONFIGURATION_UNAVAILABLE`)
 * and `itemEligibility` explicitly classifies every item in `items`.
 */
export function hasCompletePayOnDeliveryClassification<
  T extends PayOnDeliveryCartItemLike,
>(
  items: readonly T[],
  eligibility:
    | {
        reasonCode?: string | null;
        itemEligibility?: Readonly<Record<string, boolean>> | null;
      }
    | null
    | undefined
): boolean {
  if (
    items.length === 0 ||
    !eligibility ||
    eligibility.reasonCode === 'POD_CONFIGURATION_UNAVAILABLE' ||
    !eligibility.itemEligibility
  ) {
    return false;
  }

  const normalizedKeys = new Set(
    Object.keys(eligibility.itemEligibility).map((key) =>
      key.trim().toLowerCase()
    )
  );

  for (const item of items) {
    const productId = resolveCartItemProductId(item);
    if (!productId || !normalizedKeys.has(productId)) {
      return false;
    }
  }

  return true;
}

/**
 * Partitions a cart into Pay on Delivery Eligible vs Online Payment Only groups.
 * Returns `mode: 'split'` ONLY when the cart is genuinely mixed (both groups non-empty).
 */
export function partitionCartByPayOnDelivery<
  T extends PayOnDeliveryCartItemLike,
>(
  items: readonly T[],
  itemEligibility: Readonly<Record<string, boolean>> | null | undefined,
  podEnabled: boolean
): PartitionedPayOnDeliveryCart<T> {
  if (!podEnabled || !itemEligibility || items.length === 0) {
    return {
      mode: 'single',
      podItems: [],
      prepaidItems: [...items],
    };
  }

  const normalizedMap = new Map<string, boolean>();
  for (const [key, allowed] of Object.entries(itemEligibility)) {
    normalizedMap.set(key.trim().toLowerCase(), allowed === true);
  }

  const podItems: T[] = [];
  const prepaidItems: T[] = [];

  for (const item of items) {
    const productId = resolveCartItemProductId(item);
    if (!productId || !normalizedMap.has(productId)) {
      return {
        mode: 'single',
        podItems: [],
        prepaidItems: [...items],
      };
    }
    if (normalizedMap.get(productId) === true) {
      podItems.push(item);
    } else {
      prepaidItems.push(item);
    }
  }

  return {
    mode: podItems.length > 0 && prepaidItems.length > 0 ? 'split' : 'single',
    podItems,
    prepaidItems,
  };
}

/**
 * Selects the subset of cart items belonging to the active checkout group.
 */
export function selectCheckoutGroupItems<T extends PayOnDeliveryCartItemLike>(
  items: readonly T[],
  group: PayOnDeliveryCheckoutGroup,
  itemEligibility: Readonly<Record<string, boolean>> | null | undefined,
  podEnabled: boolean
): T[] {
  if (group === 'all') {
    return [...items];
  }
  const partitioned = partitionCartByPayOnDelivery(
    items,
    itemEligibility,
    podEnabled
  );
  return group === 'pod' ? partitioned.podItems : partitioned.prepaidItems;
}
