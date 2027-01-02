"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeftRight,Bell,Boxes, ChartNoAxesCombined, ChevronDown, ClipboardList, FileText, LayoutDashboard, Menu, Package, Settings2, ShoppingCart, Truck, Users, Warehouse, type LucideIcon } from "lucide-react";
import { Dialog, DropdownMenu } from "radix-ui";
import type { AnalyticsReport, CatalogKind, OrganizationProfile } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/status-state";
import { ThemeSwitcher } from "@/components/theme/theme-switcher";
import { SignOut } from "@/features/auth/components/sign-out";
import { CatalogView, catalogTitles } from "@/features/catalog/catalog-view";
import { ProductView, productTitles, type ProductRoute } from "@/features/catalog/product-view";
import { EmployeeView, type EmployeeRoute } from "@/features/employees/employee-view";
import { CustomerView, customerTitles, type CustomerRoute } from "@/features/commercial/customer-view";
import { SalesView, salesTitle, type SalesRoute } from "@/features/commercial/sales-view";
import { TransferView, transferTitle, type TransferRoute } from "@/features/commercial/transfer-view";
import { SupplierView, supplierTitles, type SupplierRoute } from "@/features/commercial/supplier-view";
import { PurchaseView, purchaseTitles, type PurchaseRoute } from "@/features/commercial/purchase-view";
import { InventorySurface, inventoryTitles, type InventoryRoute } from "@/features/inventory/inventory-view";
import { WarehouseSelector } from "@/features/warehouses/warehouse-selector";
import { WarehouseView, warehouseTitles, type WarehouseRoute } from "@/features/warehouses/warehouse-view";
import { DecisionEvidence, DecisionViewPanel, type DecisionPage } from "@/features/intelligence/decision-view";
import { ActionCenter } from "@/features/intelligence/action-center";
import { AnalyticsView } from "@/features/intelligence/analytics-view";
import { ForecastView } from "@/features/intelligence/forecast-view";
import { JobsView } from "@/features/jobs/jobs-view";
import { LargeCsvImport } from "@/features/jobs/large-csv-import";
import { NotificationBell,NotificationPreferences,NotificationsView } from "@/features/notifications/notifications-view";
import { BusinessSettings } from "./business-settings";
import { fetchWorkspace, fetchWorkspaces, workspaceDataKey, workspaceError, workspaceListKey } from "./organization-api";
import { organizationsPath } from "./organization-selector";
import { WorkspaceBoundary } from "./workspace-boundary";
import { panelClass } from "./workspace-fields";

type Page = "dashboard" | "analytics" | "resume" | "settings" | "employees" | "products" | "warehouses" | "inventory" | "suppliers" | "purchases" | "customers" | "sales" | "transfers" | "jobs" | "decisions" | "forecasting" | "action-center" | "notifications" | "notification-preferences";
type Identity = { id: string; slug: string; viewer: string };
type WorkspaceRoute = { page: Page; path: string; label: string; icon: LucideIcon };
type WorkspaceNavigation = { workspace: OrganizationProfile; viewer: string; page: Page; routes: WorkspaceRoute[] };
const desktopViewport = "(min-width: 901px)";

const titles: Record<Page, string> = {
  dashboard: "Operations overview", analytics: "Analytics", resume: "Resume setup", settings: "Business settings", employees: "Employees", products: "Products",
  warehouses: "Warehouses", inventory: "Inventory", suppliers: "Suppliers", purchases: "Purchase orders", customers: "Customers", sales: "Sales orders", transfers: "Stock transfers",
  jobs: "Import & export activity", forecasting: "Demand forecasting", decisions: "Replenishment planning", "action-center": "Action Center",
  notifications: "Notifications", "notification-preferences": "Notification preferences",
};
const employeeTitles = {
  list: "Employees", detail: "Employee details", invite: "Invite employee",
  invitations: "Pending invitations", roles: "Roles & permissions",
};
const profilePath = "/settings/profile";

type WorkspaceProps = { identity: Identity; page: Page; employeeRoute?: EmployeeRoute; catalogKind?: CatalogKind;
  report?: AnalyticsReport; reportFilters?: { from?: string; to?: string; warehouseId?: string; page?: number };
  catalogRoute?: ProductRoute; warehouseRoute?: WarehouseRoute; inventoryRoute?: InventoryRoute; supplierRoute?: SupplierRoute;
  purchaseRoute?: PurchaseRoute; customerRoute?: CustomerRoute; salesRoute?: SalesRoute; transferRoute?: TransferRoute; jobRoute?: string; intelligenceRoute?: string; actionRoute?: string; decisionPage?: DecisionPage; evidence?: { id: string; warehouseId: string } };

export function WorkspaceView(props: WorkspaceProps) {
  return <WorkspaceBoundary key={props.identity.id}><WorkspaceContent {...props} /></WorkspaceBoundary>;
}

function WorkspaceContent({ identity, page, employeeRoute, catalogKind, catalogRoute, warehouseRoute, inventoryRoute, supplierRoute,
  purchaseRoute, customerRoute, salesRoute, transferRoute, jobRoute, intelligenceRoute, actionRoute, decisionPage, evidence, report, reportFilters }: WorkspaceProps) {
  const workspace = useQuery({
    queryKey: workspaceDataKey(identity.viewer, identity.id),
    queryFn: ({ signal }) => fetchWorkspace(identity.id, signal),
    refetchOnMount: "always", refetchInterval: 15_000, retry: false,
  });
  if (workspace.isError || !workspace.isFetchedAfterMount || !workspace.data) {
    return <main id="main-content" tabIndex={-1} className="mx-auto max-w-3xl space-y-4 p-6">
      {workspace.isError ? <>
        <ErrorState title="Workspace unavailable" description={workspaceError(workspace.error)} />
        <Button variant="outline" onClick={() => void workspace.refetch()}>Try again</Button>
      </> : <LoadingState label="Checking workspace access…" />}
      <Button variant="ghost" asChild><a href={organizationsPath}>Choose a workspace</a></Button>
    </main>;
  }
  const data = workspace.data;
  const base = `/${identity.slug}`;
  const decisionTitles = { replenishment: "Replenishment planning", suppliers: "Supplier comparison", expiry: "Expiry insights", stockout: "Projected stockout" };
  const title = evidence ? "Recommendation evidence" : decisionPage ? decisionTitles[decisionPage] : employeeRoute ? employeeTitles[employeeRoute.view] : catalogKind ? catalogTitles[catalogKind]
    : catalogRoute ? productTitles[catalogRoute.view] : warehouseRoute ? warehouseTitles[warehouseRoute.view]
      : inventoryRoute ? inventoryTitles[inventoryRoute.view] : supplierRoute ? supplierTitles[supplierRoute.view]
        : purchaseRoute ? purchaseTitles[purchaseRoute.view] : customerRoute ? customerTitles[customerRoute.view]
          : salesRoute ? salesTitle(salesRoute) : transferRoute ? transferTitle(transferRoute)
            : jobRoute ? jobRoute==="import" ? "Import products" : "Job progress" : titles[page];
  const hasWarehouses = data.permissions.includes("warehouse:read");
  const hasInventory = data.permissions.includes("inventory:read") || data.permissions.includes("inventory:availability:read");
  const routes: WorkspaceRoute[] = [
    { page: "dashboard", path: `${base}/dashboard`, label: "Dashboard", icon: LayoutDashboard },
    ...(data.permissions.includes("recommendation:read") ? [{ page: "action-center" as const, path: `${base}/action-center`, label: "Action Center", icon: ClipboardList }] : []),
    { page: "resume", path: `${base}/onboarding/resume`, label: "Resume setup", icon: ClipboardList },
    ...(hasWarehouses ? [{ page: "warehouses" as const, path: `${base}/warehouses`, label: "Warehouses", icon: Warehouse }] : []),
    ...(data.permissions.includes("product:read") ? [{ page: "products" as const, path: `${base}/products`, label: "Products", icon: Package }] : []),
    ...(hasInventory ? [{ page: "inventory" as const, path: `${base}/inventory`, label: "Inventory", icon: Boxes }] : []),
    ...(data.permissions.includes("transfer:read") ? [{ page: "transfers" as const, path: `${base}/transfers`, label: "Transfers", icon: ArrowLeftRight }] : []),
    ...(data.permissions.includes("supplier:read") ? [{ page: "suppliers" as const, path: `${base}/suppliers`, label: "Suppliers", icon: Truck }] : []),
    ...(data.permissions.some((permission) => permission === "purchase:read" || permission === "purchase:receive") ?
      [{ page: "purchases" as const, path: `${base}/purchases`, label: "Purchases", icon: ShoppingCart }] : []),
    ...(data.permissions.some((permission) => permission === "sales:read" || permission === "sales:fulfill" || permission === "sales:dispatch") ?
      [{ page: "sales" as const, path: `${base}/sales`, label: "Sales", icon: FileText }] : []),
    ...(data.permissions.includes("customer:read") ? [{ page: "customers" as const, path: `${base}/customers`, label: "Customers", icon: Users }] : []),
    ...(data.permissions.includes("forecast:read") ? [{page:"forecasting" as const,path:`${base}/forecasting`,label:"Forecasting",icon:ChartNoAxesCombined}] : []),
    ...(hasInventory || data.permissions.some(permission => ["sales:read", "purchase:read", "forecast:read", "recommendation:read"].includes(permission))
      ? [{page:"analytics" as const,path:`${base}/analytics`,label:"Analytics",icon:ChartNoAxesCombined}] : []),
    ...(data.permissions.includes("recommendation:read") ? [{page:"decisions" as const,path:`${base}/forecasting/replenishment`,label:"Replenishment",icon:ClipboardList}] : []),
    {page:"notifications",path:`${base}/notifications`,label:"Notifications",icon:Bell},
    ...(data.permissions.some(permission=>permission==="product:import"||permission==="product:export"||permission==="forecast:read"||permission==="recommendation:read") ?
      [{page:"jobs" as const,path:`${base}/jobs`,label:"Import & export jobs",icon:FileText}] : []),
    ...(data.permissions.includes("member:read") ? [{ page: "employees" as const, path: `${base}/employees`, label: "Employees", icon: Users }] : []),
    ...(data.isOwner ? [{ page: "settings" as const, path: `${base}/settings/business`, label: "Business settings", icon: Settings2 }] : []),
  ];
  return (
    <div className="min-h-dvh min-[901px]:grid min-[901px]:grid-cols-[235px_minmax(0,1fr)]">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-4 focus:py-2">Skip to content</a>
      <aside id="workspace-sidebar" className="hidden border-e border-sidebar-border bg-sidebar px-3 py-5 text-sidebar-foreground min-[901px]:block">
        <div className="mb-4 min-w-0">
          <WorkspaceBrand />
          <WorkspacePicker current={data} viewer={identity.viewer} />
        </div>
        <WorkspaceLinks page={page} routes={routes} />
      </aside>
      <div className="min-w-0">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-3 sm:px-7">
          <div className="flex min-w-0 items-center gap-3">
            <WorkspaceDrawer workspace={data} viewer={identity.viewer} page={page} routes={routes} revalidating={workspace.isFetching} />
            <p className="min-w-0 wrap-anywhere text-sm text-muted-foreground">{data.name} <span aria-hidden="true">/</span> {title}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasWarehouses && <WarehouseSelector org={identity.id} slug={identity.slug} viewer={identity.viewer} />}
            <NotificationBell key={`${identity.id}/${identity.viewer}`} workspace={data} viewer={identity.viewer} />
            <ThemeSwitcher />
            <Button variant="ghost" asChild><Link href={profilePath} prefetch={false}>My account</Link></Button>
            <SignOut />
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-5xl space-y-5 px-4 py-6 sm:px-7">
          <div className="space-y-2">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
            {page === "resume" && !warehouseRoute && <p className="text-sm text-muted-foreground">Continue from your last completed step.</p>}
          </div>
          {page === "settings" && (data.isOwner ? <BusinessSettings id={identity.id} viewer={identity.viewer} />
            : <ErrorState title="Settings unavailable" description="Only the workspace owner can manage business settings." />)}
          {page === "resume" && !warehouseRoute && <OnboardingProgress workspace={data} />}
          {warehouseRoute && <WarehouseView workspace={data} viewer={identity.viewer} route={warehouseRoute} />}
          {inventoryRoute && <InventorySurface workspace={data} viewer={identity.viewer} route={inventoryRoute} />}
          {supplierRoute && <SupplierView key={data.permissions.join(",")} workspace={data} viewer={identity.viewer} route={supplierRoute} />}
          {purchaseRoute && <PurchaseView key={data.permissions.join(",")} workspace={data} viewer={identity.viewer} route={purchaseRoute} />}
          {customerRoute && <CustomerView key={data.permissions.join(",")} workspace={data} viewer={identity.viewer} route={customerRoute} />}
          {salesRoute && <SalesView key={data.permissions.join(",")} workspace={data} viewer={identity.viewer} route={salesRoute} />}
          {transferRoute && <TransferView key={data.permissions.join(",")} workspace={data} viewer={identity.viewer} route={transferRoute} />}
          {employeeRoute && <EmployeeView workspace={data} viewer={identity.viewer} route={employeeRoute} />}
          {catalogKind && <CatalogView workspace={data} viewer={identity.viewer} kind={catalogKind} />}
          {catalogRoute && <ProductView workspace={data} viewer={identity.viewer} route={catalogRoute} />}
          {page === "jobs" && (jobRoute === "import" ? <LargeCsvImport workspace={data} /> :
            <JobsView workspace={data} viewer={identity.viewer} id={jobRoute} />)}
          {page === "decisions" && evidence && <DecisionEvidence workspace={data} viewer={identity.viewer} evidence={evidence} />}
          {page === "decisions" && decisionPage && <DecisionViewPanel workspace={data} viewer={identity.viewer} page={decisionPage} />}
          {page === "forecasting" && <ForecastView workspace={data} viewer={identity.viewer} route={intelligenceRoute} />}
          {page === "action-center" && <ActionCenter key={data.permissions.join(",")} workspace={data} viewer={identity.viewer} route={actionRoute} />}
          {page === "notifications" && <NotificationsView workspace={data} viewer={identity.viewer} />}
          {page === "notification-preferences" && <NotificationPreferences workspace={data} viewer={identity.viewer} />}
          {page === "dashboard" && !data.setupComplete && (
            <section className={panelClass} aria-label="Workspace status">
              <h2 className="wrap-anywhere text-lg font-semibold">{data.name}</h2>
              <p className="mt-2 text-sm text-muted-foreground">Business profile created. Setup is in progress.</p>
              <Button className="mt-4" asChild><a href={`${base}/onboarding/resume`}>Resume setup</a></Button>
            </section>
          )}
          {(page === "dashboard" || page === "analytics") && <AnalyticsView workspace={data} viewer={identity.viewer}
            dashboard={page === "dashboard"} report={report} filters={reportFilters ?? {}} />}
        </main>
      </div>
    </div>
  );
}

function WorkspaceBrand() {
  return <div className="mt-1 mb-5 flex items-center gap-2.5 px-2 text-lg font-bold">
    <span aria-hidden="true" className="grid size-8 shrink-0 grid-cols-2 gap-0.5 rounded-md bg-emerald-700 p-1.5">
      <span className="rounded-[2px] bg-white" /><span className="rounded-[2px] bg-white" />
      <span className="rounded-[2px] bg-white" /><span className="rounded-[2px] bg-white" />
    </span>
    SupplyGrid
  </div>;
}

function WorkspaceLinks({ page, routes, onNavigate }: Pick<WorkspaceNavigation, "page" | "routes"> & { onNavigate?: () => void }) {
  const links = (items: WorkspaceRoute[]) => items.map(({ page: route, path, label, icon: Icon }) => (
    <a key={path} href={path} onClick={onNavigate} aria-current={page === route ? "page" : undefined}
      className="flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium hover:bg-muted aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground">
      <Icon className="size-4 shrink-0" aria-hidden="true" />{label}
    </a>
  ));
  const administration = routes.filter(({ page }) => page === "employees" || page === "settings" || page === "jobs" || page === "notifications");
  const operations = routes.filter(({ page }) => page === "products" || page === "warehouses" || page === "inventory" || page === "suppliers"
    || page === "purchases" || page === "customers" || page === "sales" || page === "transfers" || page === "forecasting" || page === "decisions");
  const groupClass = "px-3 pt-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase";
  return <nav aria-label="Workspace navigation" className="grid gap-1">
    {onNavigate ? <>
      <p className={groupClass}>Overview</p>
      {links(routes.filter(({ page }) => page === "dashboard" || page === "resume"))}
      {operations.length > 0 && <><p className={groupClass}>Operations</p>{links(operations)}</>}
      {administration.length > 0 && <>
        <p className={groupClass}>Administration</p>
        {links(administration)}
      </>}
    </> : links(routes)}
  </nav>;
}

function WorkspaceDrawer({ workspace, viewer, page, routes, revalidating }: WorkspaceNavigation & { revalidating: boolean }) {
  const access = `${workspace.id}:${workspace.isOwner}:${workspace.permissions.join(",")}`;
  const [drawer, setDrawer] = useState({ access, open: false });
  const [portal, setPortal] = useState<HTMLDivElement | null>(null);
  if (drawer.access !== access) setDrawer({ access, open: false });
  const setOpen = (open: boolean) => setDrawer({ access, open });
  const visibility = revalidating ? { visibility: "hidden" as const } : undefined;

  useEffect(() => {
    const desktop = window.matchMedia(desktopViewport);
    const close = () => setDrawer((previous) => previous.open ? { ...previous, open: false } : previous);
    const closeOnDesktop = () => { if (desktop.matches) close(); };
    desktop.addEventListener("change", closeOnDesktop);
    document.addEventListener("visibilitychange", close);
    return () => {
      desktop.removeEventListener("change", closeOnDesktop);
      document.removeEventListener("visibilitychange", close);
    };
  }, []);

  return <Dialog.Root open={drawer.open && drawer.access === access} onOpenChange={setOpen}>
    <Dialog.Trigger asChild>
      <Button type="button" variant="outline" size="icon" className="min-[901px]:hidden" aria-label="Open navigation" disabled={revalidating}>
        <Menu aria-hidden="true" />
      </Button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 min-[901px]:hidden" style={visibility} />
      <Dialog.Content ref={setPortal} aria-modal="true" aria-describedby={undefined} style={visibility}
        className="fixed inset-y-0 start-0 z-50 h-dvh w-[min(260px,100vw)] overflow-y-auto overscroll-contain border-e border-sidebar-border bg-sidebar px-3 py-4 text-sidebar-foreground shadow-lg min-[901px]:hidden"
        onOpenAutoFocus={(event) => {
          const firstLink = (event.target as HTMLElement).querySelector<HTMLElement>("nav a");
          if (!firstLink) return;
          event.preventDefault();
          firstLink.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (!window.matchMedia(desktopViewport).matches) return;
          event.preventDefault();
          const desktopLink = document.querySelector<HTMLElement>("#workspace-sidebar a[aria-current='page']");
          desktopLink?.focus();
        }}>
        <Dialog.Title className="sr-only">Workspace menu</Dialog.Title>
        <WorkspaceBrand />
        <WorkspacePicker current={workspace} viewer={viewer} drawerPortal={portal} onNavigate={() => setOpen(false)} />
        <Dialog.Close asChild>
          <Button type="button" variant="outline" className="my-3">Close navigation</Button>
        </Dialog.Close>
        <WorkspaceLinks page={page} routes={routes} onNavigate={() => setOpen(false)} />
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function WorkspacePicker({ current, viewer, drawerPortal, onNavigate }: {
  current: OrganizationProfile; viewer: string; drawerPortal?: HTMLDivElement | null; onNavigate?: () => void;
}) {
  const choices = useQuery({
    queryKey: workspaceListKey(viewer), queryFn: ({ signal }) => fetchWorkspaces(signal),
    refetchOnMount: "always", retry: false,
  });
  return (
    <DropdownMenu.Root modal={!onNavigate}>
      <DropdownMenu.Trigger asChild>
        <Button variant="outline" className="h-auto w-full justify-between gap-2 p-2 text-start" aria-label="Switch workspace">
          {onNavigate && <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-md bg-sidebar-accent text-xs font-semibold text-sidebar-accent-foreground">
            {current.name.split(/\s+/, 2).map((word) => Array.from(word)[0]).join("").toUpperCase()}
          </span>}
          <span className="grid min-w-0 flex-1">
            <span className="truncate">{current.name}</span>
            <span className="text-xs text-muted-foreground">{current.isOwner ? "Owner" : "Member"}</span>
          </span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={drawerPortal}>
        <DropdownMenu.Content align="start" sideOffset={5} className="z-50 max-h-[min(22rem,var(--radix-dropdown-menu-content-available-height))] w-60 overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-lg">
          <DropdownMenu.Label className="px-2 py-1 text-xs text-muted-foreground">Workspaces</DropdownMenu.Label>
          {choices.isError ? <DropdownMenu.Label className="px-2 py-1 text-sm text-destructive">Workspace list unavailable</DropdownMenu.Label>
            : !choices.data || !choices.isFetchedAfterMount ? <DropdownMenu.Label className="px-2 py-1 text-sm">Loading workspaces…</DropdownMenu.Label>
            : choices.data.map((item) => (
              <DropdownMenu.Item asChild key={item.id} onSelect={onNavigate} className="block cursor-pointer rounded-sm px-2 py-1.5 text-sm wrap-anywhere outline-none data-highlighted:bg-accent">
                <a href={`/${item.slug}/${item.setupComplete ? "dashboard" : "onboarding/resume"}`} aria-current={item.id === current.id ? "true" : undefined}>{item.name}</a>
              </DropdownMenu.Item>
            ))}
          <DropdownMenu.Separator className="my-1 border-t border-border" />
          <DropdownMenu.Item asChild onSelect={onNavigate} className="block rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent">
            <a href={organizationsPath}>Choose a workspace</a>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

const stages = [
  ["business", "Business"], ["warehouse", "Warehouse"], ["catalog", "Catalog"],
  ["openingStock", "Opening stock"], ["employees", "Employees"],
] as const;

function OnboardingProgress({ workspace }: { workspace: OrganizationProfile }) {
  const completed = stages.filter(([key]) => workspace.onboarding[key]).length;
  return (
    <section className={panelClass} aria-labelledby="progress-title">
      <h2 id="progress-title" className="text-lg font-semibold">Setup progress</h2>
      <progress value={completed} max={stages.length} className="mt-3 h-2 w-full accent-primary" aria-label="Setup progress" />
      <p className="mt-2 text-sm text-muted-foreground">{completed} of {stages.length} steps complete</p>
      <ol className="mt-4 divide-y divide-border border-t border-border">
        {stages.map(([key, label]) => (
          <li key={key} className="flex items-center justify-between gap-3 py-3 text-sm">
            <span className="font-medium">{label}</span>
            <span className={workspace.onboarding[key] ? "rounded-full bg-success px-2 py-1 text-success-foreground" : "text-muted-foreground"}>
              {workspace.onboarding[key] ? "Complete" : "Pending"}
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap gap-2">
        {!workspace.onboarding.warehouse && workspace.permissions.includes("warehouse:write") &&
          <Button asChild><a href={`/${workspace.slug}/onboarding/warehouse`}>Create your first warehouse</a></Button>}
        {workspace.onboarding.warehouse && !workspace.onboarding.catalog && workspace.permissions.includes("product:write") &&
          <Button asChild><a href={`/${workspace.slug}/products`}>Set up your catalog</a></Button>}
        {workspace.onboarding.warehouse && workspace.onboarding.catalog && !workspace.onboarding.openingStock &&
          workspace.permissions.includes("inventory:adjust") &&
          <Button asChild><a href={`/${workspace.slug}/inventory/opening-stock`}>Record your opening stock</a></Button>}
        {!workspace.onboarding.employees && workspace.permissions.includes("invitation:create") &&
          <Button asChild variant="outline"><a href={`/${workspace.slug}/employees/invite`}>Invite your team</a></Button>}
      </div>
      <p className="mt-3 text-sm text-muted-foreground">Pending steps become available as their features are released.</p>
    </section>
  );
}
