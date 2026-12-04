import { notFound } from "next/navigation";
import { requireWorkspaceSession } from "@/src/server/auth/session";
import { UUID_PATTERN } from "@/src/domain/auth/session";
import { procurementView } from "@/src/server/purchasing/procurement";
import { ProcurementWorkspace } from "@/src/features/purchasing/ProcurementWorkspace";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireWorkspaceSession();
  const { id } = await params;
  if (session.activeRole === "Site Personnel" || !UUID_PATTERN.test(id)) notFound();
  const data = await procurementView(id);
  if (!data) notFound();
  return <ProcurementWorkspace initial={data} />;
}
