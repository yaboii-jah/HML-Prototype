import { redirect } from "next/navigation";
import { requireWorkspaceSession } from "@/src/server/auth/session";
import { requestView } from "@/src/server/requests/drafts";
import { browserMrfExtractionConfigured } from "@/src/server/requests/browser-pdf";
import { SharedRequests } from "@/src/features/requests/SharedRequests";
export default async function Page({ params, searchParams }: PageProps<"/requests/[id]/edit">) {
  await requireWorkspaceSession();
  const { id } = await params;
  const { step, autofill } = await searchParams;
  const initial = await requestView(id);
  if (!initial) redirect("/sign-in");
  return <SharedRequests initial={initial} mode="edit" id={id} initialStep={step === "materials" ? 1 : step === "review" ? 2 : 0}
    initialAutofill={autofill === "1"} autofillConfigured={browserMrfExtractionConfigured()} />;
}
