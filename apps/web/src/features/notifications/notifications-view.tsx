"use client";

import { useMutation,useQuery,useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { notificationLabels,notificationTypeSchema,notificationTypes,type Notification,type NotificationFilter,
  type NotificationPreferenceChange,type NotificationType,type OrganizationProfile } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { EmptyState,ErrorState,LoadingState } from "@/components/ui/status-state";
import { Table,TableCell,TableHead } from "@/components/ui/table";
import { controlClass,panelClass } from "@/features/organizations/workspace-fields";
import { ApiClientError } from "@/lib/api-client";
import { changePreference,getNotifications,getPreferences,getUnread,markRead,notificationKey } from "./notifications-api";
import { useWorkspaceRealtime } from "./realtime";

type Props={workspace:OrganizationProfile;viewer:string};
const errorText=(error:unknown)=>error instanceof ApiClientError ? error.publicMessage??"The service could not be reached." : "Try again in a moment.";

export function NotificationBell({workspace,viewer}:Props) {
  const realtime=useWorkspaceRealtime(viewer,workspace.id);
  const unread=useQuery({queryKey:[...notificationKey(viewer,workspace.id),"unread"],queryFn:({signal})=>getUnread(workspace.id,signal),
    refetchInterval:realtime==="connected"?30_000:10_000,retry:false});
  const count=unread.isError?0:unread.data?.unread??0;
  const label=count?`Notifications, ${count} unread`:"Notifications";
  return <div className="flex items-center gap-2">
    <Button variant="outline" size="icon" className="relative" asChild>
      <Link href={`/${workspace.slug}/notifications`} aria-label={label} prefetch={false} title={label}>
        <Bell className="size-4" aria-hidden="true" />
        {count>0&&<span aria-hidden="true" className="absolute -end-1 -top-1 rounded-full bg-primary px-1 text-[10px] leading-4 text-primary-foreground">
          {count>99?"99+":count}</span>}
      </Link>
    </Button>
    {realtime==="reconnecting"&&<span role="status" className="text-xs text-muted-foreground">Reconnecting to notifications…</span>}
  </div>;
}

function resourcePath(slug:string,notice:Notification) {
  const root=`/${slug}`;
  switch(notice.resource){
    case "inventory":return notice.type==="stock.low"?`${root}/inventory/low-stock`:`${root}/inventory/expiry`;
    case "purchase":return `${root}/purchases/${notice.resourceId}`;
    case "sales":return `${root}/sales/${notice.resourceId}`;
    case "transfer":return `${root}/transfers/${notice.resourceId}`;
    case "recommendation":return `${root}/forecasting/recommendations/${notice.resourceId}?warehouseId=${notice.warehouseId}`;
  }
}

export function NotificationsView({workspace,viewer}:Props) {
  const [filter,setFilter]=useState<NotificationFilter>({state:"all"});
  const client=useQueryClient();
  const key=notificationKey(viewer,workspace.id);
  const query=useQuery({queryKey:[...key,"inbox",filter],queryFn:({signal})=>getNotifications(workspace.id,filter,signal),
    refetchInterval:15_000,retry:false});
  const mark=useMutation({mutationFn:(id?:string)=>markRead(workspace.id,id),onSuccess:()=>client.invalidateQueries({queryKey:key})});
  return <section className={`${panelClass} space-y-4`}>
    <div className="flex flex-wrap items-end gap-3">
      <label className="grid gap-2 text-sm font-medium">Read status<select className={controlClass} value={filter.state}
        onChange={({target})=>setFilter({type:filter.type,state:target.value as NotificationFilter["state"]})}>
        <option value="all">All</option><option value="unread">Unread</option><option value="read">Read</option>
      </select></label>
      <label className="grid min-w-0 gap-2 text-sm font-medium">Event<select className={controlClass} value={filter.type??""}
        onChange={({target})=>setFilter({state:filter.state,type:notificationTypeSchema.safeParse(target.value).data})}>
        <option value="">All events</option>{notificationTypes.map(type=><option key={type} value={type}>{notificationLabels[type]}</option>)}
      </select></label>
      <Button variant="outline" disabled={mark.isPending||query.isError||query.isPending} onClick={()=>mark.mutate(undefined)}>Mark all as read</Button>
      <Button variant="ghost" asChild><Link href={`/${workspace.slug}/settings/notifications`} prefetch={false}>Notification preferences</Link></Button>
    </div>
    {mark.isError&&<ErrorState title="Read status unavailable" description={errorText(mark.error)} />}
    {query.isPending?<LoadingState label="Loading notifications…" />:query.isError?<>
      <ErrorState title="Notifications unavailable" description={errorText(query.error)} />
      <Button variant="outline" onClick={()=>void query.refetch()}>Refresh notifications</Button>
    </>:query.data.items.length===0?<EmptyState title="No notifications" description="No notifications match the selected filters." />:
      <Table label="Notification inbox"><thead><tr><TableHead>Event</TableHead><TableHead>Received</TableHead><TableHead>Status</TableHead>
        <TableHead><span className="sr-only">Actions</span></TableHead></tr></thead><tbody>{query.data.items.map(notice=>{
          const path=resourcePath(workspace.slug,notice);
          return <tr key={notice.id} className="border-t"><TableCell>{path?
            <Link href={path} prefetch={false} className="font-medium underline">{notificationLabels[notice.type]}</Link>:notificationLabels[notice.type]}</TableCell>
            <TableCell>{new Date(notice.createdAt).toLocaleString()}</TableCell><TableCell>{notice.readAt?"Read":"Unread"}</TableCell>
            <TableCell>{!notice.readAt&&<Button variant="outline" size="sm" disabled={mark.isPending} onClick={()=>mark.mutate(notice.id)}>Mark as read</Button>}</TableCell>
          </tr>;
        })}</tbody></Table>}
    <div className="flex flex-wrap gap-2">
      {filter.after&&<Button variant="outline" onClick={()=>setFilter({...filter,after:undefined})}>First page</Button>}
      {query.data?.nextCursor&&<Button variant="outline" onClick={()=>setFilter({...filter,after:query.data.nextCursor??undefined})}>Next page</Button>}
    </div>
  </section>;
}

export function NotificationPreferences({workspace,viewer}:Props) {
  const client=useQueryClient();
  const key=[...notificationKey(viewer,workspace.id),"preferences"] as const;
  const query=useQuery({queryKey:key,queryFn:({signal})=>getPreferences(workspace.id,signal),retry:false});
  const change=useMutation({mutationFn:(input:NotificationPreferenceChange)=>changePreference(workspace.id,input),
    onSuccess:(preferences)=>client.setQueryData(key,preferences)});
  if(query.isPending) return <LoadingState label="Loading notification preferences…" />;
  if(query.isError) return <><ErrorState title="Preferences unavailable" description={errorText(query.error)} />
    <Button variant="outline" onClick={()=>void query.refetch()}>Refresh preferences</Button></>;
  const setting=(type:NotificationType,channel:NotificationPreferenceChange["channel"])=>query.data.find(row=>row.type===type&&row.channel===channel);
  return <section className={`${panelClass} space-y-4`}>
    {change.isError&&<ErrorState title="Preference could not be saved" description={errorText(change.error)} />}
    <Table label="Notification preferences"><thead><tr><TableHead>Event</TableHead><TableHead>In app</TableHead><TableHead>Email</TableHead></tr></thead>
      <tbody>{notificationTypes.map(type=><tr key={type} className="border-t">
        <TableCell>{notificationLabels[type]}</TableCell>
        {(["in-app","email"] as const).map(channel=>{
          const row=setting(type,channel);
          return <TableCell key={channel}><label className="inline-flex items-center gap-2">
            <input aria-label={`${notificationLabels[type]} ${channel}`} type="checkbox" checked={row?.enabled??false}
              disabled={!row||row.required||change.isPending} onChange={({target})=>change.mutate({type,channel,enabled:target.checked})} />
            {row?.required&&<span className="text-xs text-muted-foreground">Required</span>}</label></TableCell>;
        })}
      </tr>)}</tbody>
    </Table>
    <Button variant="ghost" asChild><Link href={`/${workspace.slug}/notifications`} prefetch={false}>Back to notifications</Link></Button>
  </section>;
}
