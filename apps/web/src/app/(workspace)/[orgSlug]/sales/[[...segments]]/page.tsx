import { organizationIdSchema, salesCommandSchema } from "@supplygrid/contracts";
import { notFound } from "next/navigation";
import type { SalesRoute } from "@/features/commercial/sales-view";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

function salesRoute(segments: string[]): SalesRoute {
  const [id, view] = segments;
  if (!id) return { view: "list" };
  if (id === "new" && segments.length === 1) return { view: "new" };
  if (id === "returns") {
    if (segments.length === 1) return { view: "returns" };
    if (segments.length === 2 && view === "approval-limits") return { view: "return-grants" };
    if (segments.length === 2 && view === "new") return { view: "return-start" };
    if (segments.length === 2 && view && organizationIdSchema.safeParse(view).success) return { view: "return-detail", id: view };
    notFound();
  }
  if (!organizationIdSchema.safeParse(id).success) notFound();
  if (segments.length === 1) return { view: "detail", id };
  if (segments.length === 2) {
    if (view === "edit" || view === "return") return { view, id };
    const command = salesCommandSchema.safeParse(view);
    if (command.success) return { view: "command", id, action: command.data };
  }
  notFound();
}

export default async function SalesPage({ params }: { params: Promise<{ orgSlug: string; segments?: string[] }> }) {
  const { orgSlug, segments } = await params;
  const identity = await requireWorkspace(orgSlug);
  return <WorkspaceView identity={identity} page="sales" salesRoute={salesRoute(segments ?? [])} />;
}
