"use client";

import { useEffect, useRef, useState } from "react";
import { invitationAcceptSchema } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { AuthPanel } from "@/features/auth/components/auth-panel";
import { ApiClientError } from "@/lib/api-client";
import { accept } from "./employee-api";

export function AcceptInvitation() {
  const secret = useRef<string | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (location.hash) {
      const token = new URLSearchParams(location.hash.slice(1)).get("token");
      const parsed = invitationAcceptSchema.safeParse({ token });
      secret.current = parsed.success ? parsed.data.token : null;
      // Apply the cleaned URL after the App Router installs its history integration.
      const path = location.pathname;
      queueMicrotask(() => {
        if (location.pathname === path) history.replaceState(null, "", path);
      });
    }
    const clear = () => { secret.current = null; };
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, []);

  async function join() {
    if (!secret.current) {
      setNotice("This invitation is unavailable. Open the latest invitation email or ask your workspace owner for a new link.");
      return;
    }
    setPending(true);
    setNotice("");
    try {
      const result = await accept(secret.current);
      secret.current = null;
      window.location.replace(`/${result.data.slug}/dashboard`);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        setNotice("Sign in with the invited account in a new tab, then return here and try again.");
      } else if (error instanceof ApiClientError && error.status === 404) {
        setNotice("This invitation is unavailable for the current account. Check that its invited email is verified and use the latest link.");
      } else {
        setNotice("The request could not be completed. Try again.");
      }
      setPending(false);
    }
  }

  return (
    <AuthPanel title="Accept invitation" description="Join your workspace using the verified email address that received the invitation.">
      <Button onClick={() => void join()} disabled={pending}>{pending ? "Accepting…" : "Accept invitation"}</Button>
      {notice && <p className="text-sm text-destructive" role="alert">{notice}</p>}
      <p className="flex flex-wrap gap-3 text-sm">
        <a href="/login" target="_blank" rel="noopener noreferrer" className="underline">Sign in in a new tab</a>
        <a href="/register" target="_blank" rel="noopener noreferrer" className="underline">Create an account in a new tab</a>
      </p>
    </AuthPanel>
  );
}
