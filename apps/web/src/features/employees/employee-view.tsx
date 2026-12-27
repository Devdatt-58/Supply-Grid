"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import {
  assignableRoleSchema, defaultRoleNames, invitationInputSchema, roleAssignmentSchema,
  type Employee, type F04Permission, type Invitation, type OrganizationProfile,
} from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { workspaceDataKey } from "@/features/organizations/organization-api";
import { controlClass, panelClass } from "@/features/organizations/workspace-fields";
import { ApiClientError } from "@/lib/api-client";
import * as api from "./employee-api";

export type EmployeeRoute = { view: "list" | "invite" | "invitations" | "roles" } | { view: "detail"; member: string };
type Props = { workspace: OrganizationProfile; viewer: string };
const roleLabel = (roles: Employee["roles"]) => roles.map((key) => defaultRoleNames[key]).join(", ") || "No roles assigned";
const employeePath = (workspace: OrganizationProfile) => `/${workspace.slug}/employees`;
const can = (workspace: OrganizationProfile, permission: F04Permission) => workspace.permissions.includes(permission);
const date = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value));
const roleChoices = assignableRoleSchema.options;

const deliveryLabels = {
  uncertain: "Delivery unconfirmed",
  provider_accepted: "Accepted by email provider",
  outbox_written: "Written to local outbox",
  failed: "Email delivery failed",
};
const auditLabels: Record<string, string> = {
  "member.joined": "Joined workspace", "member.reinvited": "Rejoined workspace", "member.roles_changed": "Roles changed",
  "member.deactivated": "Membership deactivated", "invitation.created": "Invitation created",
  "invitation.resent": "Invitation resent", "invitation.revoked": "Invitation revoked",
};

export function EmployeeView({ route, ...props }: Props & { route: EmployeeRoute }) {
  const { workspace } = props;
  const required = {
    list: "member:read", detail: "member:read", roles: "role:read",
    invitations: "invitation:read", invite: "invitation:create",
  } as const;
  if (!can(workspace, required[route.view])) {
    return <ErrorState title="Employee access unavailable" description="Your workspace permissions do not allow access to this page." />;
  }
  const base = employeePath(workspace);
  return <>
    <nav aria-label="Employee management" className="flex flex-wrap gap-2">
      <Button asChild variant={route.view === "list" ? "secondary" : "ghost"}><a href={base}>Employee directory</a></Button>
      {can(workspace, "invitation:read") && <Button asChild variant={route.view === "invitations" ? "secondary" : "ghost"}>
        <a href={`${base}/invitations`}>Pending invitations</a>
      </Button>}
      {can(workspace, "role:read") && <Button asChild variant={route.view === "roles" ? "secondary" : "ghost"}>
        <a href={`/${workspace.slug}/settings/roles`}>Roles &amp; permissions</a>
      </Button>}
      {can(workspace, "invitation:create") && <Button asChild><a href={`${base}/invite`}>Invite employee</a></Button>}
    </nav>
    {route.view === "list" && <Directory {...props} />}
    {route.view === "invite" && <InviteForm {...props} />}
    {route.view === "invitations" && <InvitationList {...props} />}
    {route.view === "detail" && <EmployeeDetail {...props} member={route.member} />}
    {route.view === "roles" && <Roles {...props} />}
  </>;
}

function useEmployeeQuery<T>(props: Props, key: readonly string[], read: (signal: AbortSignal) => Promise<T>) {
  const client = useQueryClient();
  const workspaceKey = workspaceDataKey(props.viewer, props.workspace.id);
  return useQuery({
    queryKey: [...workspaceKey, "employees", props.workspace.permissions.join(","), ...key],
    async queryFn({ signal }) {
      try { return await read(signal); }
      catch (error) {
        if (error instanceof ApiClientError && (error.status === 401 || error.status === 403)) {
          void client.invalidateQueries({ queryKey: workspaceKey, exact: true });
        }
        throw error;
      }
    },
    refetchOnMount: "always", gcTime: 0, retry: false,
  });
}

function useEmployeeMutation<Input, Output>(props: Props, run: (input: Input) => Promise<Output>) {
  const client = useQueryClient();
  const key = workspaceDataKey(props.viewer, props.workspace.id);
  return useMutation({
    mutationFn: run,
    onSuccess: async () => { await client.invalidateQueries({ queryKey: key }); },
    onError: (error) => {
      if (error instanceof ApiClientError && [401, 403, 404].includes(error.status ?? 0)) {
        void client.invalidateQueries({ queryKey: key, exact: true });
      }
    },
  });
}

function FetchState({ error, retry, label }: { error: unknown; retry: () => void; label: string }) {
  return error ? <div className="space-y-3">
    <ErrorState title={`${label} unavailable`} description={api.employeeError(error)} />
    <Button variant="outline" onClick={retry}>Try again</Button>
  </div> : <LoadingState label={`Loading ${label.toLowerCase()}…`} />;
}

function Pager({ cursor, next, onChange }: { cursor: string; next?: string | null; onChange: (value: string) => void }) {
  if (!cursor && !next) return null;
  return <div className="mt-3 flex flex-wrap gap-2">
    {cursor && <Button variant="outline" onClick={() => onChange("")}>First page</Button>}
    {next && <Button variant="outline" onClick={() => onChange(next)}>Next page</Button>}
  </div>;
}

function Directory(props: Props) {
  const { workspace } = props;
  const [cursor, setCursor] = useState("");
  const [filter, setFilter] = useState("");
  const showEmail = can(workspace, "member:email:read");
  const params = new URLSearchParams(filter);
  if (cursor) params.set("after", cursor);
  const result = useEmployeeQuery(props, ["directory", params.toString()], (signal) => api.employees(workspace.id, params, signal));

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string" && value.trim()) query.set(key, value.trim());
    }
    setCursor("");
    setFilter(query.toString());
  }

  return <section className={panelClass} aria-label="Employee directory">
    <form onSubmit={search} className="mb-4 grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
      <TextField label="Search employees" name="search" type="search" maxLength={120} />
      <label className="grid gap-2 text-sm font-medium">Role
        <select name="role" className={controlClass}><option value="">All roles</option>
          {(["owner", ...roleChoices] as const).map((key) => <option value={key} key={key}>{defaultRoleNames[key]}</option>)}
        </select>
      </label>
      {showEmail && <label className="grid gap-2 text-sm font-medium">Membership status
        <select name="status" className={controlClass}><option value="">All statuses</option><option value="active">Active</option>
          <option value="inactive">Inactive</option></select>
      </label>}
      <Button type="submit" variant="outline">Apply filters</Button>
    </form>
    {result.isError || !result.isFetchedAfterMount || !result.data ? <FetchState label="Employees" error={result.error} retry={() => void result.refetch()} />
      : result.data.data.length === 0 ? <EmptyState title="No employees found" description="Try a different search or filter." />
      : <Table label="Employees"><thead><tr><TableHead>Name</TableHead><TableHead>Roles</TableHead>
        {showEmail && <><TableHead>Email</TableHead><TableHead>Status</TableHead></>}
      </tr></thead><tbody>
        {result.data.data.map((item) => <tr key={item.id} className="border-t border-border">
          <TableCell><a className="font-semibold underline underline-offset-4" href={`${employeePath(workspace)}/${item.id}`}>{item.name}</a></TableCell>
          <TableCell>{roleLabel(item.roles)}</TableCell>
          {showEmail && <><TableCell>{item.email}</TableCell><TableCell className="capitalize">{item.status}</TableCell></>}
        </tr>)}
      </tbody></Table>}
    <Pager cursor={cursor} next={result.isError ? undefined : result.data?.pagination?.nextCursor} onChange={setCursor} />
  </section>;
}

function InviteForm(props: Props) {
  const [invalid, setInvalid] = useState("");
  const mutation = useEmployeeMutation(props, (input: Parameters<typeof api.issue>[1]) => api.issue(props.workspace.id, input));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = invitationInputSchema.safeParse(Object.fromEntries(new FormData(event.currentTarget)));
    if (!result.success) { setInvalid("Enter a valid email and select a role."); return; }
    setInvalid("");
    mutation.mutate(result.data);
  }
  return <form onSubmit={submit} className={`${panelClass} max-w-2xl space-y-4`}>
    <TextField name="email" type="email" label="Work email" autoComplete="email" maxLength={254} required />
    <div className="grid gap-2 text-sm font-medium">
      <label htmlFor="invitation-role">Role</label>
      <select id="invitation-role" name="role" className={controlClass} required defaultValue=""><option value="">Choose a role</option>
        {roleChoices.map((key) => <option value={key} key={key}>{defaultRoleNames[key]}</option>)}</select>
    </div>
    <p className="text-sm text-muted-foreground">The invitation expires after 72 hours. Warehouse assignments will be available with warehouse management.</p>
    {(invalid || mutation.isError) && <p className="text-sm text-destructive" role="alert">{invalid || api.employeeError(mutation.error)}</p>}
    {mutation.data && <DeliveryNotice invitation={mutation.data.data} />}
    <Button type="submit" disabled={mutation.isPending}>{mutation.isPending ? "Creating invitation…" : "Send invitation"}</Button>
  </form>;
}

function DeliveryNotice({ invitation }: { invitation: Invitation }) {
  return <p role="status" className="text-sm">Invitation saved. {deliveryLabels[invitation.delivery]}.</p>;
}

function InvitationList(props: Props) {
  const { workspace } = props;
  const [cursor, setCursor] = useState("");
  const [filter, setFilter] = useState("pending");
  const params = new URLSearchParams();
  if (filter) params.set("status", filter);
  if (cursor) params.set("after", cursor);
  const result = useEmployeeQuery(props, ["invitations", params.toString()], (signal) => api.invitations(workspace.id, params, signal));
  const resend = useEmployeeMutation(props, (id: string) => api.resend(workspace.id, id));
  const revoke = useEmployeeMutation(props, (id: string) => api.revoke(workspace.id, id));
  return <section className={panelClass} aria-label="Pending invitations">
    <label className="mb-4 grid max-w-xs gap-2 text-sm font-medium">Invitation status
      <select className={controlClass} value={filter} onChange={(event) => { setFilter(event.target.value); setCursor(""); }}>
        <option value="">All statuses</option><option value="pending">Pending</option><option value="expired">Expired</option>
        <option value="accepted">Accepted</option><option value="revoked">Revoked</option>
      </select>
    </label>
    {resend.data && <DeliveryNotice invitation={resend.data.data} />}
    {revoke.isSuccess && <p role="status" className="text-sm">Invitation revoked.</p>}
    {result.isError || !result.isFetchedAfterMount || !result.data ? <FetchState label="Invitations" error={result.error} retry={() => void result.refetch()} />
      : result.data.data.length === 0 ? <EmptyState title="No invitations found" description="Invitation activity matching this filter will appear here." />
      : <Table label="Invitations"><thead><tr><TableHead>Email</TableHead><TableHead>Role</TableHead><TableHead>Status</TableHead>
        <TableHead>Expires</TableHead><TableHead>Actions</TableHead></tr></thead><tbody>
        {result.data.data.map((item) => {
          const outstanding = item.status === "pending" || item.status === "expired";
          return <tr key={item.id} className="border-t border-border">
            <TableCell>{item.email}</TableCell><TableCell>{defaultRoleNames[item.role]}</TableCell>
            <TableCell><span className="capitalize">{item.status}</span><span className="block text-xs text-muted-foreground">{deliveryLabels[item.delivery]}</span></TableCell>
            <TableCell>{date(item.expiresAt)}</TableCell><TableCell><div className="flex flex-wrap gap-2">
              {outstanding && can(workspace, "invitation:resend") && <Action label="Resend" title="Resend invitation"
                description={`Send a new link to ${item.email}. The previous link will expire immediately.`}
                run={() => resend.mutateAsync(item.id)} />}
              {outstanding && can(workspace, "invitation:revoke") && <Action label="Revoke" title="Revoke invitation"
                description={`Cancel the invitation for ${item.email}.`} destructive run={() => revoke.mutateAsync(item.id)} />}
            </div></TableCell>
          </tr>;
        })}
      </tbody></Table>}
    <Pager cursor={cursor} next={result.isError ? undefined : result.data?.pagination?.nextCursor} onChange={setCursor} />
  </section>;
}

function Action({ label, title, description, destructive, run, children }: {
  label: string; title: string; description: string; destructive?: boolean;
  run: (fields: FormData) => Promise<unknown>; children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      await run(new FormData(event.currentTarget));
      setOpen(false);
    } catch (cause) {
      setError(api.employeeError(cause));
    } finally {
      setPending(false);
    }
  }
  return <Dialog open={open} onOpenChange={(value) => { if (!pending) { setError(""); setOpen(value); } }}>
    <DialogTrigger asChild><Button variant={destructive ? "destructive" : "outline"}>{label}</Button></DialogTrigger>
    <DialogContent title={title} description={description}>
      <form onSubmit={(event) => void confirm(event)} className="space-y-4">
        {children}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <DialogClose asChild><Button type="button" variant="outline" disabled={pending}>Cancel</Button></DialogClose>
          <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={pending}>{pending ? "Saving…" : title}</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

function EmployeeDetail(props: Props & { member: string }) {
  const { workspace, member } = props;
  const result = useEmployeeQuery(props, ["detail", member], (signal) => api.employee(workspace.id, member, signal));
  const assign = useEmployeeMutation(props, (roles: Parameters<typeof api.assign>[2]) => api.assign(workspace.id, member, roles));
  const deactivate = useEmployeeMutation(props, () => api.deactivate(workspace.id, member));
  if (result.isError || !result.isFetchedAfterMount || !result.data) {
    return <FetchState label="Employee details" error={result.error} retry={() => void result.refetch()} />;
  }
  const item = result.data.data;
  const editable = item.status === "active" && !item.roles.includes("owner");
  return <>
    <section className={`${panelClass} space-y-4`} aria-label="Employee profile">
      <h2 className="text-lg font-semibold wrap-anywhere">{item.name}</h2>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="font-medium">Roles</dt><dd>{roleLabel(item.roles)}</dd></div>
        {item.email && <div><dt className="font-medium">Work email</dt><dd className="wrap-anywhere">{item.email}</dd></div>}
        {item.status && <div><dt className="font-medium">Status</dt><dd className="capitalize">{item.status}</dd></div>}
        {item.createdAt && <div><dt className="font-medium">Member since</dt><dd>{date(item.createdAt)}</dd></div>}
      </dl>
      {can(workspace, "member:role:write") && <p className="text-sm text-muted-foreground">Warehouse assignments will be available with warehouse management.</p>}
      {assign.isSuccess && <p role="status" className="text-sm">Employee roles updated.</p>}
      {deactivate.isSuccess && <p role="status" className="text-sm">Membership deactivated.</p>}
      <div className="flex flex-wrap gap-2">
        {editable && can(workspace, "member:role:write") && <Action label="Edit employee access" title="Save roles"
          description={`Choose the roles for ${item.name} in this workspace.`}
          run={(fields) => assign.mutateAsync(roleAssignmentSchema.parse({ roles: fields.getAll("role") }))}>
          <fieldset className="space-y-2"><legend className="font-medium">Business roles</legend>
            {roleChoices.map((role) => <label key={role} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="role" value={role} defaultChecked={item.roles.includes(role)} className="size-4 accent-primary" />
              {defaultRoleNames[role]}</label>)}
          </fieldset>
        </Action>}
        {editable && can(workspace, "member:deactivate") && <Action label="Deactivate membership" title="Deactivate membership"
          description={`${item.name} will lose access to this workspace. Their membership history will be retained.`}
          destructive run={() => deactivate.mutateAsync()} />}
      </div>
    </section>
    {can(workspace, "member:audit:read") && <Audit {...props} member={member} />}
  </>;
}

function Audit(props: Props & { member: string }) {
  const [cursor, setCursor] = useState("");
  const parameters = new URLSearchParams({ member: props.member });
  if (cursor) parameters.set("after", cursor);
  const result = useEmployeeQuery(props, ["audit", props.member, cursor], (signal) => api.audit(props.workspace.id, parameters, signal));
  return <section className={panelClass} aria-label="Employee audit history">
    <h2 className="mb-3 text-lg font-semibold">Audit history</h2>
    {result.isError || !result.isFetchedAfterMount || !result.data ? <FetchState label="Audit history" error={result.error} retry={() => void result.refetch()} />
      : result.data.data.length === 0 ? <EmptyState title="No employee changes recorded" description="Role and membership changes will appear here." />
      : <ul className="divide-y divide-border">
        {result.data.data.map((row) => <li key={row.id} className="py-2 text-sm">
          <time dateTime={row.occurredAt} className="me-3 text-muted-foreground">{date(row.occurredAt)}</time>
          {auditLabels[row.action] ?? "Employee access changed"}
          {row.roles && <span className="ms-2 text-muted-foreground">{roleLabel(row.roles)}</span>}
        </li>)}
      </ul>}
    <Pager cursor={cursor} next={result.isError ? undefined : result.data?.pagination?.nextCursor} onChange={setCursor} />
  </section>;
}

function Roles(props: Props) {
  const result = useEmployeeQuery(props, ["roles"], async (signal) => {
    const [roles, permissions] = await Promise.all([api.roles(props.workspace.id, signal), api.permissions(props.workspace.id, signal)]);
    return { roles: roles.data, active: new Set(permissions.data.filter((entry) => entry.active).map((entry) => entry.key)) };
  });
  if (result.isError || !result.isFetchedAfterMount || !result.data) {
    return <FetchState label="Roles" error={result.error} retry={() => void result.refetch()} />;
  }
  const { roles, active } = result.data;
  return <>
    <section className={panelClass} aria-label="Role permissions">
      <Table label="Role permissions"><thead><tr><TableHead>Role</TableHead><TableHead>Status</TableHead><TableHead>Employee permissions</TableHead>
      </tr></thead><tbody>{roles.map((role) => <tr key={role.key} className="border-t border-border">
        <TableCell>{role.name}</TableCell><TableCell>{role.active ? "Active" : "Available with delivery"}</TableCell>
        <TableCell>{role.permissions.filter((key) => active.has(key)).join(", ") || "None"}</TableCell>
      </tr>)}</tbody></Table>
    </section>
    <section className={panelClass} aria-labelledby="approval-limits">
      <h2 id="approval-limits" className="text-lg font-semibold">Approval limits</h2>
      <p className="mt-2 text-sm text-muted-foreground">Approval authority is disabled. Limits will be configured when an approval workflow becomes available.</p>
    </section>
  </>;
}
