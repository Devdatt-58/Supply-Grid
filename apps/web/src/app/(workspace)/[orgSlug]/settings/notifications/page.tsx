import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

export default async function NotificationPreferencesPage({params}:PageProps<"/[orgSlug]/settings/notifications">) {
  const {orgSlug}=await params;
  return <WorkspaceView identity={await requireWorkspace(orgSlug)} page="notification-preferences" />;
}
