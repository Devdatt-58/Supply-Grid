import { organizationIdSchema, transferCommandSchema } from "@supplygrid/contracts";
import { notFound } from "next/navigation";
import type { TransferRoute } from "@/features/commercial/transfer-view";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

function transferRoute(segments: string[]): TransferRoute {
  const [id, action, lossId] = segments;
  if (!id) return { view: "list" };
  if (segments.length === 1 && id === "new") return { view: "new" };
  if (segments.length === 1 && id === "approval-limits") return { view: "grants" };
  if (!organizationIdSchema.safeParse(id).success) notFound();
  if (segments.length === 1) return { view: "detail", id };
  if (segments.length === 2) {
    if (action === "lots") return { view: "lots", id };
    if (action === "receipts" || action === "request-loss") return { view: "action", id, action };
    const command = transferCommandSchema.safeParse(action);
    if (command.success && command.data !== "reconcile") return { view: "action", id, action: command.data };
  }
  if (segments.length === 3 && (action === "confirm-loss" || action === "reject-loss") && lossId && organizationIdSchema.safeParse(lossId).success) {
    return { view: "action", id, action, lossId };
  }
  notFound();
}

export default async function TransfersPage({ params }: { params: Promise<{ orgSlug: string; segments?: string[] }> }) {
  const { orgSlug, segments } = await params;
  const identity = await requireWorkspace(orgSlug);
  return <WorkspaceView identity={identity} page="transfers" transferRoute={transferRoute(segments ?? [])} />;
}
