"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiSuccessSchema, revokeResultSchema, sessionListSchema } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { ApiClientError, requestApi } from "@/lib/api-client";

const queryKey = ["account", "sessions"];
const revokeResult = apiSuccessSchema(revokeResultSchema);
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function SessionTable() {
  const queries = useQueryClient();
  const [selected, setSelected] = useState<string | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const sessions = useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await requestApi("/api/v1/users/me/sessions", apiSuccessSchema(sessionListSchema), { signal })).data,
  });

  async function revoke(id?: string) {
    if (pending) return;
    setPending(true);
    setFailure("");
    try {
      const route = id ? `${encodeURIComponent(id)}/revoke` : "revoke-others";
      const result = await requestApi(`/api/v1/users/me/sessions/${route}`, revokeResult, { method: "POST" });
      if (result.data.current) {
        queries.clear();
        window.location.replace("/login");
        return;
      }
      setSelected(null);
      setBulkOpen(false);
      setNotice(id ? "Session revoked." : "Other sessions revoked.");
      await queries.invalidateQueries({ queryKey });
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) window.location.replace("/login");
      else setFailure("The session couldn’t be revoked. Try again.");
    } finally {
      setPending(false);
    }
  }

  if (sessions.isPending) return <p role="status" className="p-5 text-muted-foreground">Loading active sessions…</p>;
  if (sessions.isError) {
    const expired = sessions.error instanceof ApiClientError && sessions.error.status === 401;
    const needsFreshSession = sessions.error instanceof ApiClientError && sessions.error.status === 403;
    return (
      <div className="space-y-3 p-5">
        <p role="alert" className="text-destructive">{expired ? "Your session has expired."
          : needsFreshSession ? "Sign in again to manage your sessions." : "Active sessions could not be loaded."}</p>
        {expired || needsFreshSession
          ? <Button type="button" onClick={() => { queries.clear(); window.location.replace("/login"); }}>Sign in</Button>
          : <Button type="button" variant="outline" onClick={() => void sessions.refetch()}>Retry</Button>}
      </div>
    );
  }
  if (!sessions.data.length) return <p className="p-5 text-muted-foreground">No active sessions.</p>;

  return (
    <>
      <div className="flex justify-end px-5 pb-4">
        <Dialog open={bulkOpen} onOpenChange={(open) => {
          if (!pending) {
            setFailure("");
            setBulkOpen(open);
          }
        }}>
          <DialogTrigger asChild>
            <Button variant="outline" disabled={!sessions.data.some((session) => !session.current)}>Revoke other sessions</Button>
          </DialogTrigger>
          <DialogContent title="Revoke other sessions?" description="You’ll stay signed in here. Other devices will need to sign in again.">
            {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <DialogClose asChild><Button type="button" variant="outline" disabled={pending}>Cancel</Button></DialogClose>
              <Button type="button" variant="destructive" disabled={pending} onClick={() => void revoke()}>
                {pending ? "Revoking…" : "Revoke other sessions"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
      {notice && <p role="status" className="px-5 pb-3 text-sm">{notice}</p>}
      <Table label="Active sessions" className="min-w-[590px]">
        <thead className="bg-muted"><tr>
          <TableHead scope="col">Session</TableHead>
          <TableHead scope="col">Device</TableHead>
          <TableHead scope="col">Expires</TableHead>
          <TableHead scope="col">Status</TableHead>
          <TableHead scope="col">Action</TableHead>
        </tr></thead>
        <tbody>
          {sessions.data.map((session) => (
            <tr key={session.id} className="border-t border-border">
              <TableCell className="font-medium">{session.current ? "Current session" : "Other session"}</TableCell>
              <TableCell className="max-w-[18rem] break-words text-muted-foreground" title={session.userAgent ?? undefined}>
                {session.userAgent ?? "Unknown device"}
              </TableCell>
              <TableCell className="whitespace-nowrap"><time dateTime={session.expiresAt}>{dateFormat.format(new Date(session.expiresAt))}</time></TableCell>
              <TableCell><span className="rounded-md bg-primary/10 px-2 py-1 text-xs font-medium">{session.current ? "Current" : "Active"}</span></TableCell>
              <TableCell>
                <Dialog open={selected === session.id} onOpenChange={(open) => {
                  if (!pending) {
                    setFailure("");
                    setSelected(open ? session.id : null);
                  }
                }}>
                  <DialogTrigger asChild><Button size="sm" variant="outline">Revoke</Button></DialogTrigger>
                  <DialogContent title="Revoke session?" description={session.current
                    ? "You’ll be signed out of this browser." : "The other device will need to sign in again."}>
                    {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
                    <div className="flex flex-wrap justify-end gap-2">
                      <DialogClose asChild><Button type="button" variant="outline" disabled={pending}>Cancel</Button></DialogClose>
                      <Button type="button" variant="destructive" disabled={pending} onClick={() => void revoke(session.id)}>
                        {pending ? "Revoking…" : "Revoke session"}
                      </Button>
                    </div>
                  </DialogContent>
                </Dialog>
              </TableCell>
            </tr>
          ))}
        </tbody>
      </Table>
    </>
  );
}
