"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { actionCenterDetail, actionCenterPage, actionCenterStatus, actionCenterSummary, apiSuccessSchema,
  decisionKindSchema, recommendationCommandResult, type ActionCenterQuery, type OrganizationProfile,
  type RecommendationCommand } from "@supplygrid/contracts";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/status-state";
import { workspaceKey } from "@/features/organizations/organization-api";
import { controlClass, panelClass } from "@/features/organizations/workspace-fields";
import { listWarehouses } from "@/features/warehouses/warehouse-api";
import { ApiClientError, requestApi } from "@/lib/api-client";
import { kindName, Recommendation } from "./decision-view";
import { runDecisions } from "./intelligence-api";

const priorities = ["", "Critical", "High", "Medium", "Low"];
const states = { pending: "Needs review", approved: "Approved", rejected: "Rejected", snoozed: "Snoozed",
  executed: "Draft created", expired: "Expired", superseded: "Superseded" };
const commands: Record<RecommendationCommand, string> = {
  approve: "Approve recommendation", reject: "Reject recommendation", modify: "Modify proposal",
  snooze: "Snooze recommendation", execute: "Revalidate and create draft",
};
const path = (org: string) => `/api/v1/organizations/${org}/recommendations` as const;
const centerKey = (viewer: string, workspace: OrganizationProfile) => [...workspaceKey, viewer, workspace.id,
  "action-center", workspace.permissions.join(",")] as const;
const errorText = (error: unknown) => error instanceof ApiClientError && error.publicMessage
  ? error.publicMessage : "The request could not be completed.";
const dateTime = (value: string) => new Date(value).toLocaleString();

function queryString(query: ActionCenterQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, String(value));
  return params.toString();
}

export function ActionCenter({ workspace, viewer, route }: { workspace: OrganizationProfile; viewer: string; route?: string }) {
  if (!workspace.permissions.includes("recommendation:read")) return <ErrorState title="Action Center unavailable"
    description="Your current access does not include recommendations." />;
  if (route && route !== "history") return <ActionDetail workspace={workspace} viewer={viewer} id={route} />;
  return <ActionList workspace={workspace} viewer={viewer} history={route === "history"} />;
}

function ActionList({ workspace, viewer, history }: { workspace: OrganizationProfile; viewer: string; history: boolean }) {
  const [filter, setFilter] = useState<ActionCenterQuery>({ status: history ? "executed" : "pending" });
  const key = centerKey(viewer, workspace);
  const base = `/${workspace.slug}/action-center`;
  const locations = useInfiniteQuery({ queryKey: [...key, "warehouses"], initialPageParam: "", retry: false,
    queryFn: ({ signal, pageParam }) => listWarehouses(workspace.id, { status: "active", limit: "50", after: pageParam }, signal),
    getNextPageParam: page => page.nextCursor ?? undefined });
  const counts = useQuery({ queryKey: [...key, "summary", filter.warehouseId, filter.kind, filter.priority, filter.search], retry: false,
    refetchOnMount: "always", refetchInterval: 15_000,
    queryFn: async ({ signal }) => (await requestApi(`${path(workspace.id)}/summary?${queryString({ ...filter, status: undefined })}`,
      apiSuccessSchema(actionCenterSummary), { signal })).data });
  const list = useInfiniteQuery({ queryKey: [...key, "list", filter], initialPageParam: "", retry: false,
    refetchOnMount: "always", refetchInterval: 15_000,
    queryFn: async ({ signal, pageParam }) => (await requestApi(`${path(workspace.id)}?${queryString({ ...filter, after: pageParam })}`,
      apiSuccessSchema(actionCenterPage), { signal })).data,
    getNextPageParam: page => page.nextCursor ?? undefined });
  const items = list.data?.pages.flatMap(page => page.items) ?? [];
  const place = locations.data?.pages.flatMap(page => page.items) ?? [];
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">Review evidence and follow linked business actions.</p>
      <Button variant="outline" asChild><Link href={history ? base : `${base}/history`}>{history ? "Action Center" : "Recommendation history"}</Link></Button>
    </div>
    {counts.isError && <ErrorState title="Summary unavailable" description={errorText(counts.error)} />}
    {counts.data && !counts.isError && <section aria-label="Recommendation summary" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {(["pending", "approved", "snoozed", "executed"] as const).map(status => <button type="button" key={status}
        aria-pressed={filter.status === status} onClick={() => setFilter({ ...filter, status })}
        className={`${panelClass} text-start focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary`}>
        <span className="block text-sm text-muted-foreground">{states[status]}</span>
        <strong className="text-2xl">{counts.data[status] ?? "0"}</strong>
      </button>)}
    </section>}
    <section aria-label="Recommendation filters" className={`${panelClass} grid gap-3 sm:grid-cols-2 lg:grid-cols-5`}>
      <TextField label="Search recommendations" maxLength={100} value={filter.search ?? ""}
        onChange={event => setFilter({ ...filter, search: event.target.value })} />
      <div className="grid gap-1 text-sm"><label htmlFor="action-warehouse">Warehouse</label><select id="action-warehouse" className={controlClass} value={filter.warehouseId ?? ""}
        onChange={event => setFilter({ ...filter, warehouseId: event.target.value || undefined })}>
        <option value="">All warehouses</option>{place.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></div>
      <div className="grid gap-1 text-sm"><label htmlFor="action-priority">Priority</label><select id="action-priority" className={controlClass} value={filter.priority ?? ""}
        onChange={event => setFilter({ ...filter, priority: event.target.value as ActionCenterQuery["priority"] || undefined })}>
        <option value="">All priorities</option>{priorities.slice(1).map((label, index) => <option key={label} value={index + 1}>{label}</option>)}
      </select></div>
      <div className="grid gap-1 text-sm"><label htmlFor="action-type">Type</label><select id="action-type" className={controlClass} value={filter.kind ?? ""}
        onChange={event => setFilter({ ...filter, kind: decisionKindSchema.safeParse(event.target.value).data })}>
        <option value="">All types</option>{decisionKindSchema.options.map(kind => <option key={kind} value={kind}>{kindName[kind]}</option>)}
      </select></div>
      <div className="grid gap-1 text-sm"><label htmlFor="action-status">Status</label><select id="action-status" className={controlClass} value={filter.status ?? ""}
        onChange={event => setFilter({ ...filter, status: actionCenterStatus.safeParse(event.target.value).data })}>
        <option value="">All statuses</option>{actionCenterStatus.options.map(status => <option key={status} value={status}>{states[status]}</option>)}
      </select></div>
      {locations.hasNextPage && <Button variant="ghost" type="button" onClick={() => void locations.fetchNextPage()}>More warehouses</Button>}
      {locations.isError && <p role="status" className="text-sm text-muted-foreground">Warehouse choices are unavailable.</p>}
    </section>
    {list.isPending ? <LoadingState label="Loading recommendations…" /> : list.isError ? <>
      <ErrorState title="Recommendations unavailable" description={errorText(list.error)} />
      <Button variant="outline" onClick={() => void list.refetch()}>Refresh</Button>
    </> : items.length ? <div className="grid gap-3 md:grid-cols-2">{items.map(item => <article key={item.id} className={`${panelClass} space-y-2`}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><strong>{kindName[item.kind]}</strong>
        <span className="rounded-md border border-border px-2 py-1">{priorities[item.priority]} · {states[item.status]}</span></div>
      <h2 className="text-lg font-semibold"><Link className="hover:underline" href={`${base}/${item.id}`}>{item.product}</Link></h2>
      <p className="text-sm text-muted-foreground">{item.sku} · {item.warehouse}</p>
      <p className="text-sm">{item.explanation}</p>
      <p className="text-xs text-muted-foreground">Evidence calculated {dateTime(item.createdAt)}</p>
    </article>)}</div> : <EmptyState title="No matching recommendations" description="Choose another status, warehouse, priority or search term." />}
    {!list.isError && list.hasNextPage && <Button variant="outline" disabled={list.isFetching}
      onClick={() => void list.fetchNextPage()}>Load more</Button>}
  </div>;
}

type Detail = ReturnType<typeof actionCenterDetail.parse>;

function ActionDetail({ workspace, viewer, id }: { workspace: OrganizationProfile; viewer: string; id: string }) {
  const key = centerKey(viewer, workspace);
  const client = useQueryClient();
  const detail = useQuery({ queryKey: [...key, id], refetchOnMount: "always", refetchInterval: 15_000, retry: false,
    queryFn: async ({ signal }) => (await requestApi(`${path(workspace.id)}/${id}`, apiSuccessSchema(actionCenterDetail), { signal })).data });
  const refresh = useMutation({ mutationFn: (scope: Detail) => runDecisions(workspace.id,
    { warehouseId: scope.warehouseId, variantId: scope.variantId }, crypto.randomUUID()) });
  if (detail.isPending) return <LoadingState label="Loading recommendation evidence…" />;
  if (detail.isError) return <ErrorState title="Recommendation unavailable" description={errorText(detail.error)} />;
  const record = detail.data;
  const editable = (["pending", "approved", "snoozed"] as const).some(state => state === record.status);
  const canApprove = record.status === "pending" && record.item.state === "current";
  const canExecute = record.canExecute && record.status === "approved" && record.item.state === "current";
  const available: RecommendationCommand[] = [];
  const base = `/${workspace.slug}`;
  if (record.canReview && editable) {
    if (canApprove) available.push("approve");
    available.push("reject");
    if (record.item.state === "current") {
      if (record.quantity) available.push("modify");
      available.push("snooze");
    }
  }
  if (canExecute) available.push("execute");
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><Button variant="outline" asChild><Link href={`${base}/action-center`}>Action Center</Link></Button>
      <strong role="status">{states[record.status]}</strong></div>
    {editable && record.item.state !== "current" && <section className={`${panelClass} space-y-3`} aria-label="Stale recommendation">
      <p>Recommendation evidence changed or aged out. Recompute the recommendation before approving or creating a draft.</p>
      <Button variant="outline" disabled={refresh.isPending} onClick={() => refresh.mutate(record)}>Recompute recommendation</Button>
      {refresh.data && <Button variant="link" asChild><Link href={`${base}/jobs/${refresh.data.id}`}>View job progress</Link></Button>}
      {refresh.isError && <ErrorState title="Recompute unavailable" description={errorText(refresh.error)} />}
    </section>}
    <Recommendation item={record.item} />
    <section className={`${panelClass} space-y-2`} aria-label="Proposed action">
      <p className="text-sm">Evidence date {record.businessDate} · Decision algorithm v{record.algorithmVersion}</p>
      <p className="break-all text-sm text-muted-foreground">Source run {record.runId}</p>
      {!record.item.forecastId && <p className="text-sm">Forecast evidence is unavailable for this recommendation.</p>}
      {record.quantity && <p className="text-sm">Current proposal {record.quantity} base units. Evidence estimates reflect the original proposal.</p>}
      {record.status === "snoozed" && record.snoozedUntil && <p className="text-sm">Snoozed until {dateTime(record.snoozedUntil)}</p>}
      <div className="flex flex-wrap gap-2">
        {available.map(action => <ReviewDialog key={action} workspace={workspace.id} record={record} action={action}
          updated={() => void client.invalidateQueries({ queryKey: key })} />)}
      </div>
    </section>
    <section className={`${panelClass} space-y-2`}>
      <h2 className="text-lg font-semibold">Outcome</h2>
      {record.outcome ? <>
        <Link className="font-medium underline" href={`${base}/${record.outcome.kind === "purchase" ? "purchases" : "transfers"}/${record.outcome.id}`}>
          Open linked {record.outcome.kind === "purchase" ? "purchase order" : "transfer request"}</Link>
        <p className="text-sm">{record.outcome.status.replaceAll("_", " ")} · {record.outcome.fulfilled} accepted base units · {record.outcome.quantity} originally proposed</p>
        <p className="text-sm text-muted-foreground">Observed {dateTime(record.outcome.observedAt)}. Measured financial impact is unavailable.</p>
      </> : <p className="text-sm text-muted-foreground">No accessible linked business outcome.</p>}
    </section>
    <section className={`${panelClass} space-y-2`}>
      <h2 className="text-lg font-semibold">Audit timeline</h2>
      <ol className="space-y-2 text-sm"><li>Generated {dateTime(record.item.createdAt)}</li>
        {record.history.map(entry => <li className="border-t border-border pt-2" key={entry.version}>{commands[entry.action]} · {dateTime(entry.at)}
          {entry.reason && <p className="wrap-anywhere text-muted-foreground">{entry.reason}</p>}</li>)}
        {record.statusAt && <li>{states[record.status]} · {dateTime(record.statusAt)}</li>}
      </ol>
    </section>
  </div>;
}

function ReviewDialog({ workspace, record, action, updated }: { workspace: string; record: Detail; action: RecommendationCommand; updated: () => void }) {
  const [open, setOpen] = useState(false);
  const mutation = useMutation({ mutationFn: (body: object) => requestApi(`${path(workspace)}/${record.item.id}/${action}`,
    apiSuccessSchema(recommendationCommandResult), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    onSuccess: () => { setOpen(false); updated(); } });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reason = String(form.get("reason") ?? "").trim();
    if (!reason) return;
    const values = { version: record.version, reason };
    if (action === "modify") mutation.mutate({ ...values, quantity: form.get("quantity") });
    else if (action === "snooze") mutation.mutate({ ...values, until: new Date(String(form.get("until"))).toISOString() });
    else mutation.mutate(values);
  }
  return <Dialog open={open} onOpenChange={value => { setOpen(value); mutation.reset(); }}>
    <DialogTrigger asChild><Button variant={action === "approve" || action === "execute" ? "default" : "outline"}>{commands[action]}</Button></DialogTrigger>
    <DialogContent title={commands[action]} description={action === "execute"
      ? "Create a business draft for the approved quantity. The draft follows its normal approval process."
      : action === "modify" ? "Reduce the quantity within the original constraints. The revised proposal requires approval."
        : action === "snooze" ? `Choose a time before the evidence expires at ${dateTime(record.item.expiresAt)}.`
          : "Record the reason for your decision in the recommendation history."}>
      <form className="space-y-3" onSubmit={submit}>
        {action === "modify" && <TextField label="Quantity in base units" name="quantity" defaultValue={record.quantity ?? ""}
          inputMode="numeric" pattern="[1-9][0-9]{0,18}" required />}
        {action === "snooze" && <TextField label="Snooze until" type="datetime-local" name="until" required />}
        <TextField label="Reason" name="reason" maxLength={400} required />
        {mutation.isError && <><ErrorState title="Action could not be completed" description={errorText(mutation.error)} />
          <Button type="button" variant="outline" onClick={() => { setOpen(false); updated(); }}>Refresh recommendation</Button></>}
        <Button type="submit" disabled={mutation.isPending}>{mutation.isPending ? "Submitting…" : commands[action]}</Button>
      </form>
    </DialogContent>
  </Dialog>;
}
