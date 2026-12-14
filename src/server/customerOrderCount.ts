import supabaseAdmin from './supabase';

export async function getCustomerOrderCount(userId: string, legacyCount: number): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from('orders')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);

  if (error) throw error;
  if (!Number.isSafeInteger(count) || count === null || count < 0 ||
      !Number.isSafeInteger(legacyCount) || legacyCount < 0) {
    throw new Error('Invalid customer order count');
  }
  const total = count + legacyCount;
  if (!Number.isSafeInteger(total)) throw new Error('Invalid customer order count');
  return total;
}
