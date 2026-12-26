import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

export default async function ResumePage({ params }: PageProps<"/[orgSlug]/onboarding/resume">) {
  return <WorkspaceView page="resume" identity={await requireWorkspace((await params).orgSlug)} />;
}
