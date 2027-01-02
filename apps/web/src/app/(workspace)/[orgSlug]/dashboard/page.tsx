import { analyticsQuery } from "@supplygrid/contracts";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

export default async function DashboardPage({ params, searchParams }: PageProps<"/[orgSlug]/dashboard">) {
  const values = await searchParams;
  const filters = analyticsQuery.safeParse({ from: values.from, to: values.to, warehouseId: values.warehouseId });
  return <WorkspaceView page="dashboard" identity={await requireWorkspace((await params).orgSlug)} reportFilters={filters.data} />;
}
