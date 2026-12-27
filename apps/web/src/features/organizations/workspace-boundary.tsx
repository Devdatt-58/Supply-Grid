"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { workspaceKey } from "./organization-api";

/** Document navigation isolates workspace history. Revalidate browser-restored pages before exposing their contents. */
export function WorkspaceBoundary({ children }: { children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const client = useQueryClient();
  useEffect(() => {
    const root = document.documentElement;
    const previousVisibility = root.style.visibility;
    let visibilityVersion = 0;
    let leaving = false;
    const hide = () => {
      leaving = true;
      if (panel.current) panel.current.hidden = true;
      root.style.visibility = "hidden";
      void client.cancelQueries({ queryKey: workspaceKey });
      client.removeQueries({ queryKey: workspaceKey });
    };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload(); };
    const verifyVisibility = async () => {
      const version = ++visibilityVersion;
      // Dialogs and menus can render outside the workspace panel.
      root.style.visibility = "hidden";
      await client.cancelQueries({ queryKey: workspaceKey });
      if (leaving || version !== visibilityVersion || document.visibilityState !== "visible") return;
      await client.refetchQueries({ queryKey: workspaceKey, type: "active" });
      if (!leaving && version === visibilityVersion && document.visibilityState === "visible") {
        root.style.visibility = previousVisibility;
      }
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", verifyVisibility);
    return () => {
      visibilityVersion++;
      if (!leaving) root.style.visibility = previousVisibility;
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", verifyVisibility);
    };
  }, [client]);
  return <div ref={panel}>{children}</div>;
}
