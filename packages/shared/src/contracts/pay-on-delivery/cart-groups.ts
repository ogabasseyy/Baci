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
  const raw = item.product_id ?? item.productId ?? item.id ?? '';
  return raw.trim().toLowerCase();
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
