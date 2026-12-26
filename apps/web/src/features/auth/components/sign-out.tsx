"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { submitAuth } from "@/lib/api-client";

export function SignOut() {
  const queries = useQueryClient();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      await submitAuth("sign-out", {});
      queries.clear();
      window.location.replace("/login");
    } catch {
      setFailed(true);
      setPending(false);
    }
  }

  return (
    <div>
      <Button type="button" variant="outline" onClick={() => void signOut()} disabled={pending}>{pending ? "Signing out…" : "Sign out"}</Button>
      {failed && <p role="alert" className="mt-2 text-sm text-destructive">Sign-out failed. Try again.</p>}
    </div>
  );
}
