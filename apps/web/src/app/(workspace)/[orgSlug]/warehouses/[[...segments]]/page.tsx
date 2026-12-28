import { notFound } from "next/navigation";
import { organizationIdSchema } from "@supplygrid/contracts";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";
import type { WarehouseRoute } from "@/features/warehouses/warehouse-view";

function warehouseRoute(segments: string[]): WarehouseRoute {
  const [id, view] = segments;
  if (!id) return { view: "list" };
  if (id === "new" && segments.length === 1) return { view: "new" };
  if (!organizationIdSchema.safeParse(id).success) notFound();
  if (segments.length === 1) return { view: "detail", id: id.toLowerCase() };
  if (segments.length === 2 && (view === "edit" || view === "staff" || view === "capacity" || view === "inventory")) {
    return { view, id: id.toLowerCase() };
  }
  notFound();
}

export default async function WarehousesPage({ params }: PageProps<"/[orgSlug]/warehouses/[[...segments]]">) {
  const { orgSlug, segments } = await params;
  const identity = await requireWorkspace(orgSlug);
  return <WorkspaceView identity={identity} page="warehouses" warehouseRoute={warehouseRoute(segments ?? [])} />;
}
