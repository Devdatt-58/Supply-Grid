"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { ChevronDown, ClipboardList, LayoutDashboard, Settings2 } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import type { OrganizationProfile } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/status-state";
import { ThemeSwitcher } from "@/components/theme/theme-switcher";
import { SignOut } from "@/features/auth/components/sign-out";
import { BusinessSettings } from "./business-settings";
import { fetchWorkspace, fetchWorkspaces, workspaceDataKey, workspaceError, workspaceListKey } from "./organization-api";
import { organizationsPath } from "./organization-selector";
import { WorkspaceBoundary } from "./workspace-boundary";
import { panelClass } from "./workspace-fields";

type Page = "dashboard" | "resume" | "settings";
type Identity = { id: string; slug: string; viewer: string };

const titles: Record<Page, string> = { dashboard: "Workspace overview", resume: "Resume setup", settings: "Business settings" };
const profilePath = "/settings/profile";

export function WorkspaceView({ identity, page }: { identity: Identity; page: Page }) {
  return <WorkspaceBoundary key={identity.id}><WorkspaceContent identity={identity} page={page} /></WorkspaceBoundary>;
}

function WorkspaceContent({ identity, page }: { identity: Identity; page: Page }) {
  const workspace = useQuery({
    queryKey: workspaceDataKey(identity.viewer, identity.id),
    queryFn: ({ signal }) => fetchWorkspace(identity.id, signal),
    refetchOnMount: "always", retry: false,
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
  const routes = [
    { page: "dashboard", path: `${base}/dashboard`, label: "Dashboard", icon: LayoutDashboard },
    { page: "resume", path: `${base}/onboarding/resume`, label: "Resume setup", icon: ClipboardList },
    ...(data.isOwner ? [{ page: "settings", path: `${base}/settings/business`, label: "Business settings", icon: Settings2 }] : []),
  ];
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[235px_minmax(0,1fr)]">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-4 focus:py-2">Skip to content</a>
      <aside className="border-b border-sidebar-border bg-sidebar px-3 py-4 text-sidebar-foreground md:border-e md:border-b-0 md:py-5">
        <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-3 md:block">
          <div className="my-1 flex items-center gap-2.5 px-2 text-lg font-bold md:mb-5">
            <span aria-hidden="true" className="grid size-8 shrink-0 grid-cols-2 gap-0.5 rounded-md bg-emerald-700 p-1.5">
              <span className="rounded-[2px] bg-white" /><span className="rounded-[2px] bg-white" />
              <span className="rounded-[2px] bg-white" /><span className="rounded-[2px] bg-white" />
            </span>
            SupplyGrid
          </div>
          <WorkspacePicker current={data} viewer={identity.viewer} />
        </div>
        <nav aria-label="Workspace navigation" className="flex flex-wrap gap-1 md:grid">
          {routes.map(({ page: route, path, label, icon: Icon }) => (
            <a key={path} href={path} aria-current={page === route ? "page" : undefined}
              className="flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium hover:bg-muted aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground">
              <Icon className="size-4 shrink-0" aria-hidden="true" />{label}
            </a>
          ))}
        </nav>
      </aside>
      <div className="min-w-0">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-3 sm:px-7">
          <p className="min-w-0 wrap-anywhere text-sm text-muted-foreground">{data.name} <span aria-hidden="true">/</span> {titles[page]}</p>
          <div className="flex flex-wrap items-center gap-2">
            <ThemeSwitcher />
            <Button variant="ghost" asChild><Link href={profilePath} prefetch={false}>My account</Link></Button>
            <SignOut />
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-5xl space-y-5 px-4 py-6 sm:px-7">
          <div className="space-y-2">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{titles[page]}</h1>
            {page === "resume" && <p className="text-sm text-muted-foreground">Continue from your last completed step.</p>}
          </div>
          {page === "settings" && (data.isOwner ? <BusinessSettings id={identity.id} viewer={identity.viewer} />
            : <ErrorState title="Settings unavailable" description="Only the workspace owner can manage business settings." />)}
          {page === "resume" && <OnboardingProgress workspace={data} />}
          {page === "dashboard" && (
            <section className={panelClass} aria-label="Workspace status">
              <h2 className="wrap-anywhere text-lg font-semibold">{data.name}</h2>
              <p className="mt-2 text-sm text-muted-foreground">{data.setupComplete ? "Business setup is complete." : "Business profile created. Setup is in progress."}</p>
              {!data.setupComplete && <Button className="mt-4" asChild><a href={`${base}/onboarding/resume`}>Resume setup</a></Button>}
            </section>
          )}
        </main>
      </div>
    </div>
  );
}

function WorkspacePicker({ current, viewer }: { current: OrganizationProfile; viewer: string }) {
  const choices = useQuery({
    queryKey: workspaceListKey(viewer), queryFn: ({ signal }) => fetchWorkspaces(signal),
    refetchOnMount: "always", retry: false,
  });
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="outline" className="h-auto max-w-full justify-between gap-2 p-2 text-start md:w-full" aria-label="Switch workspace">
          <span className="grid min-w-0 flex-1">
            <span className="truncate">{current.name}</span>
            <span className="text-xs text-muted-foreground">{current.isOwner ? "Owner" : "Member"}</span>
          </span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={5} className="z-50 max-h-[min(22rem,var(--radix-dropdown-menu-content-available-height))] w-60 overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-lg">
          <DropdownMenu.Label className="px-2 py-1 text-xs text-muted-foreground">Workspaces</DropdownMenu.Label>
          {choices.isError ? <DropdownMenu.Label className="px-2 py-1 text-sm text-destructive">Workspace list unavailable</DropdownMenu.Label>
            : !choices.data || !choices.isFetchedAfterMount ? <DropdownMenu.Label className="px-2 py-1 text-sm">Loading workspaces…</DropdownMenu.Label>
            : choices.data.map((item) => (
              <DropdownMenu.Item asChild key={item.id} className="block cursor-pointer rounded-sm px-2 py-1.5 text-sm wrap-anywhere outline-none data-highlighted:bg-accent">
                <a href={`/${item.slug}/${item.setupComplete ? "dashboard" : "onboarding/resume"}`} aria-current={item.id === current.id ? "true" : undefined}>{item.name}</a>
              </DropdownMenu.Item>
            ))}
          <DropdownMenu.Separator className="my-1 border-t border-border" />
          <DropdownMenu.Item asChild className="block rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent">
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
      <p className="mt-3 text-sm text-muted-foreground">Pending steps become available as their features are released.</p>
    </section>
  );
}
