import { notFound } from 'next/navigation';
import { requireWorkspaceSession } from '@/src/server/auth/session';
import { transferView } from '@/src/server/transfers/transfers';
import { initialMonitoringView } from '@/src/server/monitoring/monitoring';
import { TransfersWorkspace } from '@/src/features/transfers/TransfersWorkspace';
import { id } from '@/src/domain/purchasing/contracts';

export default async function Page({ params }: { params:Promise<{ id:string }> }) {
  const session=await requireWorkspaceSession();
  const route=await params;
  if (!id(route.id) || session.activeRole!=='Procurement') notFound();
  const [view, lifecycle]=await Promise.all([
    transferView(route.id), initialMonitoringView('lifecycle', { target:route.id }),
  ]);
  if (!view?.sourcing) notFound();
  return <TransfersWorkspace initial={view} sourcingPage lifecycle={lifecycle} />;
}
