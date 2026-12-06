import { supabase } from '@/lib/supabase';

export async function fetchCustomerSavedAddresses(
  merchantId: string,
  customerId: string
): Promise<unknown> {
  const { data, error } = await supabase
    .from('customers')
    .select('saved_addresses')
    .eq('merchant_id', merchantId)
    .eq('id', customerId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw error;
  return data?.saved_addresses;
}
