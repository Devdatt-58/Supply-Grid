
import { notFound } from "next/navigation";
import { organizationIdSchema } from "@supplygrid/contracts";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

export default async function ForecastPage({ params }: PageProps<"/[orgSlug]/forecasting/[[...segments]]">) {
  const { orgSlug, segments } = await params;
  const [route] = segments ?? [];
  if ((segments?.length ?? 0) === 1 && (route === "replenishment" || route === "stockout-evidence")) {
    return <WorkspaceView identity={await requireWorkspace(orgSlug)} page="decisions" decisionPage={route === "replenishment" ? "replenishment" : "stockout"} />;
  }
  if ((segments?.length ?? 0) > 1 || (route && !["accuracy", "import", "runs"].includes(route) &&
    !organizationIdSchema.safeParse(route).success)) notFound();
  return <WorkspaceView identity={await requireWorkspace(orgSlug)} page="forecasting" intelligenceRoute={route} />;
}
