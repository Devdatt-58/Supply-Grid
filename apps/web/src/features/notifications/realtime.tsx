"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect,useState } from "react";
import { io } from "socket.io-client";
import { realtimeHintSchema } from "@supplygrid/contracts";
import { jobsKey } from "@/features/jobs/jobs-api";
import { workspaceDataKey } from "@/features/organizations/organization-api";
import { notificationKey } from "./notifications-api";

export function useWorkspaceRealtime(viewer:string,org:string) {
  const client=useQueryClient();
  const [status,setStatus]=useState<"connecting"|"connected"|"reconnecting">("connecting");
  useEffect(()=>{
    const socket=io({path:"/api/realtime/socket.io",auth:{organizationId:org},transports:["polling"],
      reconnectionAttempts:8,timeout:7_000,forceNew:true});
    const refresh=()=>{
      void client.invalidateQueries({queryKey:notificationKey(viewer,org)});
      void client.invalidateQueries({queryKey:workspaceDataKey(viewer,org)});
      void client.invalidateQueries({queryKey:jobsKey(viewer,org)});
    };
    const connected=()=>{setStatus("connected");refresh();};
    const retry=()=>setStatus("reconnecting");
    const invalidated=(value:unknown)=>{
      const hint=realtimeHintSchema.safeParse(value);
      if(!hint.success) return;
      const category=hint.data.category;
      const key=category==="notifications"?notificationKey(viewer,org)
        : category==="jobs"?jobsKey(viewer,org):workspaceDataKey(viewer,org);
      void client.invalidateQueries({queryKey:key});
    };
    socket.on("connect",connected).on("connect_error",retry).on("disconnect",retry).on("invalidate",invalidated);
    return ()=>{socket.off("connect",connected).off("connect_error",retry).off("disconnect",retry).off("invalidate",invalidated);socket.disconnect();};
  },[client,org,viewer]);
  return status;
}
