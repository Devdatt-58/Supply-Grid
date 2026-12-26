"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/status-state";
import { SignOut } from "@/features/auth/components/sign-out";
import { fetchWorkspaces, workspaceError, workspaceListKey } from "./organization-api";
import { WorkspaceBoundary } from "./workspace-boundary";
import { panelClass } from "./workspace-fields";

export const organizationsPath = "/organizations";
export const createWorkspacePath = "/onboarding/business";

export function OrganizationSelector({ viewer, verified }: { viewer: string; verified: boolean }) {
  const workspaces = useQuery({ queryKey: workspaceListKey(viewer), queryFn: ({ signal }) => fetchWorkspaces(signal), retry: false,
    refetchOnMount: "always", staleTime: 0 });
  return (
    <WorkspaceBoundary>
      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-[1100px] space-y-6 px-4 pb-12 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-2">
            <h1 className="text-3xl font-bold tracking-tight">Choose your workspace</h1>
            <p className="text-sm text-muted-foreground">Select a workspace to open it or resume setup.</p>
          </div>
          {verified && <Button asChild><Link href={createWorkspacePath} prefetch={false}>Create workspace</Link></Button>}
        </div>
        {!verified && <p className="rounded-md border border-border bg-card p-3 text-sm">
          Verify your email before creating a workspace. <Link href="/verify-email" prefetch={false} className="font-medium text-primary underline">Verify email</Link>
        </p>}
        <section className={panelClass} aria-label="Available workspaces">
          {workspaces.isError ? (
            <div className="space-y-3">
              <ErrorState title="Workspaces unavailable" description={workspaceError(workspaces.error)} />
              <Button variant="outline" onClick={() => void workspaces.refetch()}>Try again</Button>
            </div>
          ) : !workspaces.data || !workspaces.isFetchedAfterMount ? <LoadingState label="Loading workspaces…" />
            : workspaces.data.length === 0 ? (
              <EmptyState title="No workspaces yet" description="Workspaces you can access will appear here." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[310px] text-left text-sm">
                  <thead className="text-muted-foreground"><tr>
                    <th scope="col" className="py-2 pr-3">Organization</th>
                    <th scope="col" className="py-2 pr-3">Role</th>
                    <th scope="col" className="py-2">Membership</th>
                  </tr></thead>
                  <tbody>{workspaces.data.map((workspace) => (
                    <tr key={workspace.id} className="border-t border-border">
                      <th scope="row" className="py-3 pr-3 font-medium">
                        <a className="block wrap-anywhere rounded-sm text-primary underline-offset-4 hover:underline"
                          href={`/${workspace.slug}/${workspace.setupComplete ? "dashboard" : "onboarding/resume"}`}>{workspace.name}</a>
                      </th>
                      <td className="py-3 pr-3">{workspace.isOwner ? "Owner" : "Member"}</td>
                      <td className="py-3">Active</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
        </section>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="ghost" asChild><Link href="/settings/profile" prefetch={false}>My account</Link></Button>
          <SignOut />
        </div>
      </main>
    </WorkspaceBoundary>
  );
}
