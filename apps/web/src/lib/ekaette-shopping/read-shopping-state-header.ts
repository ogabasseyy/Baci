import { shoppingStateSchema } from '@/schemas/ekaette-shopping-state';

export function readShoppingStateHeader(value: string | null) {
  if (!value || value.length > 3500) return undefined;
  try {
    const result = shoppingStateSchema.safeParse(
      JSON.parse(decodeURIComponent(value))
    );
    return result.success && !result.data.checkpoint ? result.data : undefined;
  } catch {
    return undefined;
  }
}
