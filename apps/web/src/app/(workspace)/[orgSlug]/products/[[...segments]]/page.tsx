import { notFound } from "next/navigation";
import { organizationIdSchema } from "@supplygrid/contracts";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";
import type { ProductRoute } from "@/features/catalog/product-view";

function productRoute(segments: string[]): ProductRoute {
  const [product, section, variant, action] = segments;
  if (!product) return { view: "list" };
  if (segments.length === 1 && (product === "new" || product === "barcode" || product === "import")) return { view: product };
  if (!organizationIdSchema.safeParse(product).success) notFound();
  if (segments.length === 1) return { view: "detail", product };
  if (segments.length === 2 && (section === "edit" || section === "archive" || section === "variants")) return { view: section, product };
  if (section === "variants" && segments.length === 3 && variant === "new") return { view: "variant-new", product };
  if (section === "variants" && segments.length === 4 && variant && organizationIdSchema.safeParse(variant).success) {
    if (action === "edit") return { view: "variant-edit", product, variant };
    if (action === "archive") return { view: "variant-archive", product, variant };
  }
  notFound();
}

export default async function ProductsPage({ params }: PageProps<"/[orgSlug]/products/[[...segments]]">) {
  const { orgSlug, segments } = await params;
  const identity = await requireWorkspace(orgSlug);
  const [kind] = segments ?? [];
  if (segments?.length === 1 && (kind === "categories" || kind === "brands" || kind === "units")) {
    return <WorkspaceView identity={identity} page="products" catalogKind={kind} />;
  }
  return <WorkspaceView identity={identity} page="products" catalogRoute={productRoute(segments ?? [])} />;
}
