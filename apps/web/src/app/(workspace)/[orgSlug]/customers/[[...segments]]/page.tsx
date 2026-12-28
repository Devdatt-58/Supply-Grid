import { organizationIdSchema } from "@supplygrid/contracts";
import { notFound } from "next/navigation";
import type { CustomerRoute } from "@/features/commercial/customer-view";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

function customerRoute(segments: string[]): CustomerRoute {
  const [id, view, addressId] = segments;
  if (!id) return { view: "list" };
  if (id === "new" && segments.length === 1) return { view: "new" };
  if (!organizationIdSchema.safeParse(id).success) notFound();
  if (segments.length === 1) return { view: "detail", id };
  if (segments.length === 2 && (view === "edit" || view === "orders" || view === "address")) return { view, id };
  if (segments.length === 3 && view === "address" && addressId && organizationIdSchema.safeParse(addressId).success) {
    return { view: "edit-address", id, addressId };
  }
  notFound();
}

export default async function CustomersPage({ params }: { params: Promise<{ orgSlug: string; segments?: string[] }> }) {
  const { orgSlug, segments } = await params;
  const identity = await requireWorkspace(orgSlug);
  return <WorkspaceView identity={identity} page="customers" customerRoute={customerRoute(segments ?? [])} />;
}
