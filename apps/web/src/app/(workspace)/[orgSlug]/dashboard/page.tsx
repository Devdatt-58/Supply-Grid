import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

export default async function DashboardPage({ params }: PageProps<"/[orgSlug]/dashboard">) {
  return <WorkspaceView page="dashboard" identity={await requireWorkspace((await params).orgSlug)} />;
}
