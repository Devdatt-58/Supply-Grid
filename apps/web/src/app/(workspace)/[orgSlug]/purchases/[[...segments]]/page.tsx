import { notFound } from "next/navigation";
import { organizationIdSchema } from "@supplygrid/contracts";
import type { PurchaseRoute } from "@/features/commercial/purchase-view";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

function purchaseRoute(segments: string[]): PurchaseRoute {
  const [first, second] = segments;
  if (!first) return { view: "list" };
  if (segments.length === 1) {
    if (first === "new" || first === "approvals" || first === "receipts" || first === "returns") return { view: first };
    if (first === "approval-limits") return { view: "grants" };
    if (organizationIdSchema.safeParse(first).success) return { view: "detail", orderId: first };
  }
  if (segments.length === 2) {
    if (first === "receipts" && organizationIdSchema.safeParse(second).success) return { view: "receipt-detail", receiptId: second };
    if (organizationIdSchema.safeParse(first).success &&
      (second === "edit" || second === "receipt" || second === "receipts" || second === "returns" || second === "timeline" || second === "amendment")) {
      return { view: second, orderId: first };
    }
  }
  notFound();
}

export default async function PurchasesPage({ params }: { params: Promise<{ orgSlug: string; segments?: string[] }> }) {
  const { orgSlug, segments } = await params;
  const identity = await requireWorkspace(orgSlug);
  return <WorkspaceView identity={identity} page="purchases" purchaseRoute={purchaseRoute(segments ?? [])} />;
}
