
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

export default async function ExpiryInsightsPage({ params }: PageProps<"/[orgSlug]/inventory/expiry-insights">) {
  const { orgSlug } = await params;
  return <WorkspaceView identity={await requireWorkspace(orgSlug)} page="decisions" decisionPage="expiry" />;
}
