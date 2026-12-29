
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

export default async function SupplierComparisonPage({ params }: PageProps<"/[orgSlug]/suppliers/compare">) {
  const { orgSlug } = await params;
  return <WorkspaceView identity={await requireWorkspace(orgSlug)} page="decisions" decisionPage="suppliers" />;
}
