'use server';
import { revalidatePath } from 'next/cache';
import { runDeliveryCommand } from '@/src/server/deliveries/deliveries';
export async function deliveryCommandAction(input: unknown) {
  const result = await runDeliveryCommand(input);
  if (result.ok) {
    revalidatePath('/deliveries');
    revalidatePath('/deliveries/new');
  }
  return result;
}
