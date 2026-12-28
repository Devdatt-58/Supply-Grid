import { notFound } from "next/navigation";
import { organizationIdSchema } from "@supplygrid/contracts";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";
import type { InventoryRoute } from "@/features/inventory/inventory-view";

const views = {
  batches: "batches", movements: "movements", reservations: "reservations", adjustments: "adjustments",
  expiry: "expiring", "low-stock": "low-stock", reconciliation: "reconciliation", "opening-stock": "opening",
  "approval-authority": "authority",
} as const;

function parseRoute(segments: string[]): InventoryRoute {
  const [page, id, warehouse] = segments;
  if (!page) return { view: "balances" };
  if (page === "sku" && segments.length === 3 && organizationIdSchema.safeParse(id).success &&
      organizationIdSchema.safeParse(warehouse).success) return { view: "detail", variantId: id, warehouseId: warehouse };
  if ((page === "batches" || page === "movements") && segments.length === 2 && organizationIdSchema.safeParse(id).success) {
    return { view: page, batchId: id };
  }
  if (segments.length === 1 && Object.hasOwn(views, page)) return { view: views[page as keyof typeof views] };
  notFound();
}

export default async function InventoryPage({ params }: PageProps<"/[orgSlug]/inventory/[[...segments]]">) {
  const { orgSlug, segments } = await params;
  const identity = await requireWorkspace(orgSlug);
  return <WorkspaceView identity={identity} page="inventory" inventoryRoute={parseRoute(segments ?? [])} />;
}
