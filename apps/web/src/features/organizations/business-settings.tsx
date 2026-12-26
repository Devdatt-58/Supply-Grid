"use client";

import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  archiveOrganizationSchema, organizationSettingsInputSchema, transferOwnershipSchema, type OrganizationSettings,
} from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { ErrorState, LoadingState } from "@/components/ui/status-state";
import {
  archiveWorkspace, fetchWorkspaceSettings, transferWorkspace, updateWorkspaceSettings, workspaceDataKey, workspaceError,
} from "./organization-api";
import { controlClass, panelClass, readWorkspaceFields, submitError, WorkspaceFields } from "./workspace-fields";
import { organizationsPath } from "./organization-selector";

export function BusinessSettings({ id, viewer }: { id: string; viewer: string }) {
  const settings = useQuery({
    queryKey: [...workspaceDataKey(viewer, id), "settings"],
    queryFn: ({ signal }) => fetchWorkspaceSettings(id, signal),
    refetchOnMount: "always", retry: false,
  });
  if (settings.isError) return (
    <div className="space-y-3">
      <ErrorState title="Settings unavailable" description={workspaceError(settings.error)} />
      <Button variant="outline" onClick={() => void settings.refetch()}>Try again</Button>
    </div>
  );
  if (!settings.data || !settings.isFetchedAfterMount) return <LoadingState label="Loading business settings…" />;
  return <SettingsForm settings={settings.data} viewer={viewer} />;
}

function SettingsForm({ settings, viewer }: { settings: OrganizationSettings; viewer: string }) {
  const client = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setNotice("");
    const { name, currency, timezone } = readWorkspaceFields(event);
    const result = organizationSettingsInputSchema.safeParse({ name, currency, timezone });
    if (!result.success) {
      setFailure(result.error.issues[0]?.message ?? "Check your business details.");
      submitError(event, result.error.issues[0]?.path[0]);
      return;
    }
    setFailure("");
    setSaving(true);
    try {
      const updated = await updateWorkspaceSettings(settings.id, result.data);
      client.setQueryData(workspaceDataKey(viewer, settings.id), updated);
      await client.invalidateQueries({ queryKey: workspaceDataKey(viewer, settings.id) });
      setNotice("Business settings saved.");
    } catch (error) {
      setFailure(workspaceError(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-5">
      <section className={panelClass} aria-labelledby="profile-title">
        <h2 id="profile-title" className="mb-4 text-lg font-semibold">Organization identity and locale</h2>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <fieldset disabled={saving} className="grid gap-4">
            <WorkspaceFields values={settings} slug={settings.slug} />
          </fieldset>
          {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
          {notice && <p role="status" className="text-sm font-medium text-primary">{notice}</p>}
          <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save changes"}</Button>
        </form>
      </section>
      <section className={panelClass} aria-labelledby="ownership-title">
        <h2 id="ownership-title" className="text-lg font-semibold">Workspace ownership</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {settings.eligibleOwners.length
            ? "Transfer ownership to an active member with a verified email address."
            : "An eligible active member is required before ownership can be transferred."}
        </p>
        {settings.eligibleOwners.length > 0 && <ConfirmationDialog action="transfer" settings={settings} />}
      </section>
      <section className={panelClass} aria-labelledby="archive-title">
        <h2 id="archive-title" className="text-lg font-semibold">Archive workspace</h2>
        <p className="mt-2 text-sm text-muted-foreground">Archiving removes workspace access and retains its records and history.</p>
        <ConfirmationDialog action="archive" settings={settings} />
      </section>
    </div>
  );
}

function ConfirmationDialog({ action, settings }: { action: "transfer" | "archive"; settings: OrganizationSettings }) {
  const transfer = action === "transfer";
  const title = transfer ? "Transfer ownership" : "Archive workspace";
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button className="mt-4" variant={transfer ? "outline" : "destructive"}>{title}</Button>
      </DialogTrigger>
      <DialogContent title={title} description={transfer
        ? "Confirm the transfer. Your membership stays active and the recipient becomes the owner."
        : "Confirm archive. Members will immediately lose access to this workspace."}>
        <ConfirmationForm action={action} settings={settings} />
      </DialogContent>
    </Dialog>
  );
}

function ConfirmationForm({ action, settings }: { action: "transfer" | "archive"; settings: OrganizationSettings }) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const transfer = action === "transfer";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    const confirmation = { password: fields.get("password"), reason: fields.get("reason") };
    const target = transfer
      ? transferOwnershipSchema.safeParse({ ...confirmation, membershipId: fields.get("membershipId") })
      : archiveOrganizationSchema.safeParse({ ...confirmation, workspaceName: fields.get("workspaceName") });
    if (!target.success) {
      setFailure("Complete all confirmation fields.");
      submitError(event, target.error.issues[0]?.path[0]);
      return;
    }
    setFailure("");
    setPending(true);
    try {
      if ("membershipId" in target.data) {
        await transferWorkspace(settings.id, target.data);
        window.location.replace(`/${settings.slug}/dashboard`);
      } else {
        await archiveWorkspace(settings.id, target.data);
        window.location.replace(organizationsPath);
      }
    } catch (error) {
      setFailure(workspaceError(error));
      setPending(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4">
      <fieldset disabled={pending} className="grid gap-4">
        {transfer ? (
          <label className="grid gap-2 text-sm font-medium">New owner
            <select name="membershipId" className={controlClass} required defaultValue="">
              <option value="" disabled>Choose an eligible member</option>
              {settings.eligibleOwners.map((member) => <option key={member.id} value={member.id}>{member.name} ({member.email})</option>)}
            </select>
          </label>
        ) : <TextField label="Workspace name" name="workspaceName" required maxLength={120} description={`Enter ${settings.name} to confirm.`} />}
        <label className="grid gap-2 text-sm font-medium">Reason
          <textarea className={`${controlClass} min-h-20 py-2`} name="reason" rows={3} maxLength={500} required />
        </label>
        <TextField label="Current password" name="password" type="password" autoComplete="current-password" required maxLength={128} />
      </fieldset>
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <DialogClose asChild><Button type="button" variant="outline" disabled={pending}>Cancel</Button></DialogClose>
        <Button variant={transfer ? "default" : "destructive"} type="submit" disabled={pending}>
          {pending ? "Confirming…" : transfer ? "Confirm transfer" : "Confirm archive"}
        </Button>
      </div>
    </form>
  );
}
