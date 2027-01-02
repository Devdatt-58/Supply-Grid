import { analyticsQuery, analyticsReport } from "@supplygrid/contracts";
import { notFound } from "next/navigation";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

export default async function AnalyticsPage({ params, searchParams }: PageProps<"/[orgSlug]/analytics/[[...segments]]">) {
  const { orgSlug, segments = [] } = await params;
  const [segment] = segments;
  const report = analyticsReport.safeParse(segment);
  if (segments.length > 1 || (segment && !report.success)) notFound();
  const values = await searchParams;
  const filters = analyticsQuery.safeParse({ from: values.from, to: values.to, warehouseId: values.warehouseId, page: values.page });
  return <WorkspaceView identity={await requireWorkspace(orgSlug)} page="analytics" report={report.data} reportFilters={filters.data} />;
}
