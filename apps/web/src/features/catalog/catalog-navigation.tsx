import { Button } from "@/components/ui/button";
import type { OrganizationProfile } from "@supplygrid/contracts";

export function CatalogNavigation({ workspace, current }: { workspace: OrganizationProfile; current: string }) {
  const base = `/${workspace.slug}/products`;
  const tabs = [
    { key: "list", label: "Products", path: base },
    { key: "categories", label: "Categories", path: `${base}/categories` },
    { key: "units", label: "Units of measure", path: `${base}/units` },
    { key: "brands", label: "Brands", path: `${base}/brands` },
    { key: "barcode", label: "Barcode lookup", path: `${base}/barcode` },
    ...(workspace.permissions.includes("product:import") ? [{ key: "import", label: "Import products", path: `${base}/import` }] : []),
  ];
  return <nav aria-label="Product catalog" className="flex flex-wrap gap-2">
    {tabs.map(({ key, label, path }) => <Button key={key} asChild variant={current === key ? "secondary" : "ghost"}>
      <a href={path} aria-current={current === key ? "page" : undefined}>{label}</a>
    </Button>)}
  </nav>;
}
