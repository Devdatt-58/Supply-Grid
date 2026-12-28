import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

export default async function FirstWarehousePage({ params }: PageProps<"/[orgSlug]/onboarding/warehouse">) {
  const { orgSlug } = await params;
  const identity = await requireWorkspace(orgSlug);
  return <WorkspaceView identity={identity} page="resume" warehouseRoute={{ view: "onboarding" }} />;
}
