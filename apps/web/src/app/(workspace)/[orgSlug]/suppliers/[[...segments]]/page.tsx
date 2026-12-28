import { notFound } from "next/navigation";
import { organizationIdSchema } from "@supplygrid/contracts";
import type { SupplierRoute } from "@/features/commercial/supplier-view";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

function supplierRoute(segments: string[]): SupplierRoute {
  const [id, view] = segments;
  if (!id) return { view: "list" };
  if (id === "new" && segments.length === 1) return { view: "new" };
  if (!organizationIdSchema.safeParse(id).success) notFound();
  if (segments.length === 1) return { view: "detail", id };
  if (segments.length === 2 && (view === "edit" || view === "products" || view === "prices" || view === "purchase-history")) {
    return { view, id };
  }
  notFound();
}

export default async function SuppliersPage({ params }: { params: Promise<{ orgSlug: string; segments?: string[] }> }) {
  const { orgSlug, segments } = await params;
  const identity = await requireWorkspace(orgSlug);
  return <WorkspaceView identity={identity} page="suppliers" supplierRoute={supplierRoute(segments ?? [])} />;
}
