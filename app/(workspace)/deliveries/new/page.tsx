import { deliveriesView } from '@/src/server/deliveries/deliveries';
import { requireWorkspaceSession } from '@/src/server/auth/session';
import { DeliveryWorkspace } from '@/src/features/deliveries/DeliveryWorkspace';
export default async function Page({ searchParams }: PageProps<"/deliveries/new">) {
  await requireWorkspaceSession();
  const view = await deliveriesView();
  if (!view) throw Error('Delivery data is unavailable. Sign in again.');
  const { poId, parentDeliveryId } = await searchParams;
  const source = parentDeliveryId !== undefined
    ? { parentDeliveryId: typeof parentDeliveryId === 'string' ? parentDeliveryId : '' }
    : poId !== undefined ? { poId: typeof poId === 'string' ? poId : '' } : undefined;
  return <DeliveryWorkspace key={JSON.stringify(source)} initial={view} create source={source} />;
}
