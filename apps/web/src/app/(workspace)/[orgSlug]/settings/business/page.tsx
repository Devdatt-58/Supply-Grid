import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

export default async function SettingsPage({ params }: PageProps<"/[orgSlug]/settings/business">) {
  return <WorkspaceView page="settings" identity={await requireWorkspace((await params).orgSlug)} />;
}
