import { organizationIdSchema } from "@supplygrid/contracts";
import { notFound } from "next/navigation";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

export default async function ActionCenterPage({ params }: { params: Promise<{ orgSlug: string; segments?: string[] }> }) {
  const { orgSlug, segments = [] } = await params;
  const [route] = segments;
  if (segments.length > 1 || (route && route !== "history" && !organizationIdSchema.safeParse(route).success)) notFound();
  return <WorkspaceView identity={await requireWorkspace(orgSlug)} page="action-center" actionRoute={route} />;
}
