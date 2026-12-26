"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { workspaceKey } from "./organization-api";

/** Document navigation isolates workspace history. Revalidate browser-restored pages before exposing their contents. */
export function WorkspaceBoundary({ children }: { children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const client = useQueryClient();
  useEffect(() => {
    const hide = () => {
      if (panel.current) panel.current.hidden = true;
      document.documentElement.style.visibility = "hidden";
      void client.cancelQueries({ queryKey: workspaceKey });
      client.removeQueries({ queryKey: workspaceKey });
    };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload(); };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
    };
  }, [client]);
  return <div ref={panel}>{children}</div>;
}
