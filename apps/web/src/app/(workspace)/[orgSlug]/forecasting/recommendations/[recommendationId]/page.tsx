
import { notFound } from "next/navigation";
import { organizationIdSchema } from "@supplygrid/contracts";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

export default async function DecisionEvidencePage({ params, searchParams }: PageProps<"/[orgSlug]/forecasting/recommendations/[recommendationId]">) {
  const { orgSlug, recommendationId } = await params;
  const { warehouseId } = await searchParams;
  const location = organizationIdSchema.safeParse(warehouseId);
  if (!location.success || !organizationIdSchema.safeParse(recommendationId).success) notFound();
  return <WorkspaceView identity={await requireWorkspace(orgSlug)} page="decisions" evidence={{ id: recommendationId, warehouseId: location.data }} />;
}
