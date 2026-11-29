import type { createClient } from '@/lib/supabase/client';

/**
 * Checks whether the signed-in user already owns a merchant record with a
 * completed `business_name`, failing safely to `false` on transient errors.
 */
export async function hasCompletedMerchant(
  supabase: ReturnType<typeof createClient>,
  userId: string
): Promise<boolean> {
  if (typeof supabase.from !== 'function') return false;
  try {
    const { data: existingMerchant } = await supabase
      .from('merchants')
      .select('business_name')
      .eq('user_id', userId)
      .maybeSingle();
    return Boolean(existingMerchant?.business_name);
  } catch {
    return false;
  }
}
