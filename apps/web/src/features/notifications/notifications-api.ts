import { apiSuccessSchema,notificationCountSchema,notificationListSchema,notificationPreferencesSchema,notificationReadResultSchema,
  type NotificationFilter,type NotificationPreferenceChange } from "@supplygrid/contracts";
import { requestApi } from "@/lib/api-client";

const root=(org:string):`/api/v1/organizations/${string}`=>`/api/v1/organizations/${org}`;
export const notificationKey=(viewer:string,org:string)=>["notifications",viewer,org] as const;

export async function getNotifications(org:string,filter:NotificationFilter,signal:AbortSignal) {
  const query=new URLSearchParams({state:filter.state});
  if(filter.after) query.set("after",filter.after);
  if(filter.type) query.set("type",filter.type);
  return (await requestApi(`${root(org)}/notifications?${query}`,apiSuccessSchema(notificationListSchema),{signal})).data;
}

export async function getUnread(org:string,signal:AbortSignal) {
  return (await requestApi(`${root(org)}/notifications/unread-count`,apiSuccessSchema(notificationCountSchema),{signal})).data;
}

export async function markRead(org:string,id?:string) {
  const url=id?`${root(org)}/notifications/${id}/read` as const:`${root(org)}/notifications/read-all` as const;
  return (await requestApi(url,apiSuccessSchema(notificationReadResultSchema),{method:id?"PATCH":"POST"})).data;
}

export async function getPreferences(org:string,signal:AbortSignal) {
  return (await requestApi(`${root(org)}/notification-preferences`,apiSuccessSchema(notificationPreferencesSchema),{signal})).data;
}

export async function changePreference(org:string,input:NotificationPreferenceChange) {
  return (await requestApi(`${root(org)}/notification-preferences`,apiSuccessSchema(notificationPreferencesSchema),{
    method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(input),
  })).data;
}
