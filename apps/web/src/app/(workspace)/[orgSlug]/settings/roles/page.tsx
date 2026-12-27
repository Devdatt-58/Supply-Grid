import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

export default async function RolesPage({ params }: PageProps<"/[orgSlug]/settings/roles">) {
  const identity = await requireWorkspace((await params).orgSlug);
  return <WorkspaceView identity={identity} page="employees" employeeRoute={{ view: "roles" }} />;
}
