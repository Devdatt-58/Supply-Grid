"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { barcodeSchema, productFiltersSchema, type ProductFilters } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { workspaceDataKey } from "@/features/organizations/organization-api";
import { controlClass, panelClass } from "@/features/organizations/workspace-fields";
import { ApiClientError } from "@/lib/api-client";
import { requestExport } from "@/features/jobs/jobs-api";
import { CatalogNavigation } from "./catalog-navigation";
import { CatalogImport } from "./catalog-import";
import { barcodeLookup, downloadCsv, listProducts, productError, readProduct, readVariant } from "./product-api";
import { CatalogPicker, type ProductWorkspace } from "./product-fields";
import { ProductForm } from "./product-form";

export type ProductRoute = { view: "list" | "new" | "barcode" | "import" }
  | { view: "detail" | "variants" | "edit" | "archive" | "variant-new"; product: string }
  | { view: "variant-edit" | "variant-archive"; product: string; variant: string };

export const productTitles: Record<ProductRoute["view"], string> = {
  list: "Products", new: "Add product", barcode: "Barcode lookup", import: "Import products", detail: "Product details",
  edit: "Edit product", archive: "Archive product", variants: "Product variants", "variant-new": "Add variant",
  "variant-edit": "Edit variant", "variant-archive": "Archive variant",
};

function useProductQuery<T>(props: ProductWorkspace, queryKey: readonly unknown[], run: (signal: AbortSignal) => Promise<T>, enabled = true, paging = false) {
  const client = useQueryClient();
  const key = workspaceDataKey(props.viewer, props.workspace.id);
  return useQuery({ queryKey: [...key, "products", props.workspace.permissions.join(","), ...queryKey], enabled, gcTime: 0, retry: false,
    refetchOnMount: "always", placeholderData: paging ? keepPreviousData : undefined, async queryFn({ signal }) {
      try { return await run(signal); }
      catch (error) {
        if (error instanceof ApiClientError && [401, 403].includes(error.status ?? 0)) void client.invalidateQueries({ queryKey: key, exact: true });
        throw error;
      }
    } });
}

function Failure({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="space-y-3"><ErrorState title="Catalog unavailable" description={productError(error)} />
    <Button onClick={retry} variant="outline">Try again</Button></div>;
}

export function ProductView({ route, ...props }: ProductWorkspace & { route: ProductRoute }) {
  const { workspace } = props;
  const canWrite = workspace.permissions.includes("product:write");
  const editing = route.view === "new" || ["edit", "archive", "variant-new", "variant-edit", "variant-archive"].includes(route.view);
  if (!workspace.permissions.includes("product:read") || editing && !canWrite ||
      route.view === "import" && !workspace.permissions.includes("product:import")) {
    return <ErrorState title="Catalog access unavailable" description="Your workspace permissions do not allow access to this page." />;
  }
  return <>
    <CatalogNavigation workspace={workspace} current={route.view} />
    {route.view === "list" && <ProductList {...props} />}
    {route.view === "new" && <ProductForm {...props} mode="new" />}
    {route.view === "import" && <CatalogImport {...props} />}
    {route.view === "barcode" && <Barcode {...props} />}
    {"product" in route && <ProductDetailView key={`${route.product}:${workspace.permissions.join(",")}`} {...props} route={route} />}
  </>;
}

function price(value: string | null | undefined, currency: string | null | undefined) {
  return value === null || value === undefined ? "—" : `${currency ?? ""} ${value}`.trim();
}

function ProductList(props: ProductWorkspace) {
  const { workspace } = props;
  const [filters, setFilters] = useState<ProductFilters>(() => productFiltersSchema.parse({}));
  const [validation, setValidation] = useState(false);
  const [cursor, setCursor] = useState("");
  const [includeCost, setIncludeCost] = useState(false);
  const base = `/${workspace.slug}/products`;
  const canWrite = workspace.permissions.includes("product:write");
  const sell = workspace.permissions.includes("product:sell-price:read");
  const cost = workspace.permissions.includes("product:purchase-price:read");
  const canExport = workspace.permissions.includes("product:export");
  const result = useProductQuery(props, ["list", filters, cursor], (signal) => listProducts(workspace.id, filters, cursor, signal));
  const exported = useMutation({ mutationFn: () => downloadCsv(workspace.id, filters, includeCost) });
  const [exportKey,setExportKey]=useState("");
  const background=useMutation({mutationFn:(key:string)=>requestExport(workspace.id,{filters,includePurchasePrice:includeCost},key)});

  return <div className="space-y-4"><section className={`${panelClass} space-y-4`}>
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      const raw = new FormData(event.currentTarget);
      const next = productFiltersSchema.safeParse({ search: raw.get("search") || undefined, status: raw.get("status") ?? "active",
        sort: raw.get("sort"), direction: raw.get("direction"), categoryId: raw.get("categoryId") || undefined, brandId: raw.get("brandId") || undefined });
      setValidation(!next.success);
      if (next.success) { setFilters(next.data); setCursor(""); exported.reset(); background.reset(); setExportKey(""); }
    }}>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <TextField label="Search products" type="search" name="search" maxLength={120} placeholder="Name, SKU or barcode" />
        <CatalogPicker {...props} name="categoryId" label="Category" kind="categories" />
        <CatalogPicker {...props} name="brandId" label="Brand" kind="brands" />
        {canWrite && <label className="grid gap-2 text-sm font-medium">Status<select className={controlClass} name="status">
          <option value="active">Active</option><option value="archived">Archived</option><option value="all">All</option>
        </select></label>}
        <label className="grid gap-2 text-sm font-medium">Sort by<select className={controlClass} name="sort">
          <option value="name">Product name</option><option value="sku">SKU</option><option value="updated">Last updated</option>
        </select></label>
        <label className="grid gap-2 text-sm font-medium">Direction<select className={controlClass} name="direction">
          <option value="asc">Ascending</option><option value="desc">Descending</option>
        </select></label>
      </div>
      {validation && <p className="text-sm text-destructive" role="alert">Check the catalog filters.</p>}
      <div className="flex flex-wrap gap-2"><Button type="submit" variant="outline">Apply filters</Button>
        {canWrite && <Button asChild><a href={`${base}/new`}>Add product</a></Button>}
        {canExport && <Button type="button" variant="outline" disabled={exported.isPending} onClick={() => exported.mutate()}>
          {exported.isPending ? "Preparing CSV…" : "Export CSV"}</Button>}
        {canExport && (background.data ? <Button variant="outline" asChild>
          <a href={`/${workspace.slug}/jobs/${background.data.id}`}>View export progress</a></Button> :
          <Button type="button" variant="outline" disabled={background.isPending} onClick={()=>{
            const key=exportKey||crypto.randomUUID();setExportKey(key);background.mutate(key);
          }}>{background.isPending?"Submitting…":"Export in background"}</Button>)}
      </div>
      {canExport && cost && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includeCost}
        onChange={(event) => {setIncludeCost(event.target.checked);background.reset();setExportKey("");}} /> Include purchase prices</label>}
      {exported.isError && <p role="alert" className="text-sm text-destructive">{exported.error.message}</p>}
      {background.isError && <p role="alert" className="text-sm text-destructive">{productError(background.error)}</p>}
    </form>
  </section><section className={`${panelClass} space-y-4`}>
    {result.isPending && <LoadingState label="Loading products…" />}
    {result.isError && <Failure error={result.error} retry={() => void result.refetch()} />}
    {result.data && <>
      <p className="text-sm text-muted-foreground" role="status">{result.data.productCount} products · {result.data.skuCount} SKUs</p>
      {result.data.items.length ? <Table label="Products"><thead><tr className="border-b text-muted-foreground">
        <TableHead>Product</TableHead><TableHead>SKU</TableHead><TableHead>Category</TableHead><TableHead>Brand</TableHead>
        <TableHead>Unit</TableHead>{sell && <TableHead>Selling price</TableHead>}{cost && <TableHead>Purchase price</TableHead>}<TableHead>Status</TableHead>
      </tr></thead><tbody>{result.data.items.map((item) => <tr key={item.id} className="border-b last:border-0">
        <TableCell><a className="font-medium underline-offset-4 hover:underline" href={`${base}/${item.productId}`}>{item.name}</a></TableCell>
        <TableCell>{item.sku}</TableCell><TableCell>{item.categoryName ?? "—"}</TableCell><TableCell>{item.brandName ?? "—"}</TableCell>
        <TableCell>{item.unitName}</TableCell>{sell && <TableCell>{price(item.sellingPrice, item.currency)}</TableCell>}
        {cost && <TableCell>{price(item.purchasePrice, item.currency)}</TableCell>}<TableCell>{item.archived ? "Archived" : "Active"}</TableCell>
      </tr>)}</tbody></Table> : <EmptyState title="No products found" description="Change the filters or add a product to this workspace." />}
    </>}
    {(cursor || result.data?.nextCursor) && <div className="flex gap-2">
      {cursor && <Button variant="outline" onClick={() => setCursor("")}>First page</Button>}
      {result.data?.nextCursor && <Button variant="outline" onClick={() => setCursor(result.data?.nextCursor ?? "")}>Next page</Button>}
    </div>}
  </section></div>;
}

function Barcode(props: ProductWorkspace) {
  const [code, setCode] = useState("");
  const [invalid, setInvalid] = useState(false);
  const result = useProductQuery(props, ["barcode", code], (signal) => barcodeLookup(props.workspace.id, code, signal), !!code);
  return <section className={`${panelClass} space-y-4`}>
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
      event.preventDefault();
      const input = barcodeSchema.safeParse(new FormData(event.currentTarget).get("barcode"));
      setInvalid(!input.success);
      setCode(input.success ? input.data : "");
      if (input.success && input.data === code) void result.refetch();
    }}><TextField label="Barcode" name="barcode" required maxLength={64} error={invalid ? "Enter a valid GTIN or internal barcode." : undefined} />
      <Button type="submit">Look up barcode</Button></form>
    {code && result.isPending && <LoadingState label="Looking up barcode…" />}
    {result.isError && <Failure error={result.error} retry={() => void result.refetch()} />}
    {result.data && <p role="status"><a className="underline" href={`/${props.workspace.slug}/products/${result.data.id}`}>{result.data.name}</a>
      {` · ${result.data.sku}${result.data.archived ? " · Archived" : ""}`}</p>}
  </section>;
}

function ProductDetailView({ route, ...props }: ProductWorkspace & { route: Extract<ProductRoute, { product: string }> }) {
  const [cursor, setCursor] = useState("");
  const id = route.product;
  const variantId = "variant" in route ? route.variant : "";
  const { workspace } = props;
  const root = `/${workspace.slug}/products/${id}`;
  const result = useProductQuery(props, ["detail", id, cursor], (signal) => readProduct(workspace.id, id, cursor, signal), true, true);
  const variant = useProductQuery(props, ["variant", variantId], (signal) => readVariant(workspace.id, variantId, signal), !!variantId);
  if (result.isError) return <Failure error={result.error} retry={() => void result.refetch()} />;
  if (variantId && variant.isError) return <Failure error={variant.error} retry={() => void variant.refetch()} />;
  if (!result.data || variantId && !variant.data) return <LoadingState label="Loading product…" />;
  const detail = result.data;
  const product = detail?.product;
  if (variant.data && variant.data.productId !== id) return <ErrorState title="Variant unavailable" description="Choose a variant from this product." />;
  if (route.view !== "detail" && route.view !== "variants") {
    if (product?.archived || variant.data?.archived) return <ErrorState title="Archived catalog record" description="Archived products and variants retain their history." />;
    return <ProductForm {...props} mode={route.view} detail={detail} variant={variant.data} choices={detail?.variants}
      onMore={detail?.nextVariant ? () => setCursor(detail.nextVariant ?? "") : undefined} />;
  }
  if (!detail || !product) return <LoadingState label="Loading product…" />;
  const canWrite = workspace.permissions.includes("product:write") && !product.archived;
  const sell = workspace.permissions.includes("product:sell-price:read");
  const cost = workspace.permissions.includes("product:purchase-price:read");
  return <div className="space-y-4">
    <nav aria-label="Product details" className="flex flex-wrap gap-2">
      <Button asChild variant={route.view === "detail" ? "secondary" : "ghost"}><a href={root}>Overview</a></Button>
      <Button asChild variant={route.view === "variants" ? "secondary" : "ghost"}><a href={`${root}/variants`}>Variants</a></Button>
    </nav>
    {route.view === "detail" && <section className={`${panelClass} space-y-3`}>
      <h2 className="text-xl font-semibold">{product.name}</h2>
      {product.description && <p className="whitespace-pre-line text-sm">{product.description}</p>}
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[["Status", product.archived ? "Archived" : "Active"], ["Category", product.categoryName], ["Brand", product.brandName],
          ["HSN", product.hsn], ["Batch tracking", product.batchTracking ? "Required" : "Optional"],
          ["Expiry tracking", product.expiryTracking ? "Required" : "Optional"]].map(([label, value]) =>
          <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="font-medium">{value || "—"}</dd></div>)}
      </dl>
      {canWrite && <div className="flex flex-wrap gap-2">
        <Button asChild><a href={`${root}/edit`}>Edit product</a></Button>
        <Button asChild variant="outline"><a href={`${root}/archive`}>Archive product</a></Button>
      </div>}
    </section>}
    <section className={`${panelClass} space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Sellable variants</h2>
        {canWrite && <Button asChild><a href={`${root}/variants/new`}>Add variant</a></Button>}</div>
      <Table label="Product variants"><thead><tr className="border-b text-muted-foreground">
        <TableHead>SKU</TableHead><TableHead>Barcode</TableHead><TableHead>Unit</TableHead><TableHead>Pack multiple</TableHead>
        {sell && <TableHead>Selling price</TableHead>}{cost && <TableHead>Purchase price</TableHead>}<TableHead>Status</TableHead>
        {canWrite && <TableHead>Actions</TableHead>}
      </tr></thead><tbody>{detail.variants.map((item) => <tr key={item.id} className="border-b last:border-0">
        <TableCell>{item.sku}{item.id === product.defaultVariantId && <span className="block text-xs text-muted-foreground">Default</span>}
          {Object.entries(item.attributes).map(([key, value]) => <span key={key} className="block text-xs text-muted-foreground">{key}: {value}</span>)}</TableCell>
        <TableCell>{item.barcode ?? "—"}</TableCell><TableCell>{item.unitName}</TableCell><TableCell>{item.packMultiple}</TableCell>
        {sell && <TableCell>{price(item.sellingPrice, item.currency)}</TableCell>}{cost && <TableCell>{price(item.purchasePrice, item.currency)}</TableCell>}
        <TableCell>{item.archived ? "Archived" : "Active"}</TableCell>
        {canWrite && <TableCell>{!item.archived && <div className="flex gap-1">
          <Button asChild variant="ghost" aria-label={`Edit ${item.sku}`}><a href={`${root}/variants/${item.id}/edit`}>Edit</a></Button>
          <Button asChild variant="ghost" aria-label={`Archive ${item.sku}`}><a href={`${root}/variants/${item.id}/archive`}>Archive</a></Button>
        </div>}</TableCell>}
      </tr>)}</tbody></Table>
      {(cursor || detail.nextVariant) && <div className="flex gap-2">
        {cursor && <Button variant="outline" onClick={() => setCursor("")}>First variants</Button>}
        {detail.nextVariant && <Button variant="outline" onClick={() => setCursor(detail.nextVariant ?? "")}>Next variants</Button>}
      </div>}
    </section>
  </div>;
}
