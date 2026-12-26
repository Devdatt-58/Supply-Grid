"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { accountSummarySchema, apiSuccessSchema, updateProfileSchema, type AccountSummary } from "@supplygrid/contracts";
import { ApiClientError, requestApi } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";

export function ProfileForm({ account }: { account: AccountSummary }) {
  const [name, setName] = useState(account.name);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFailure("");
    setSaved(false);
    const parsed = updateProfileSchema.safeParse({ name });
    if (!parsed.success) {
      setFailure("Enter your full name.");
      return;
    }
    setPending(true);
    try {
      const updated = await requestApi("/api/v1/users/me", apiSuccessSchema(accountSummarySchema), {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.data),
      });
      setName(updated.data.name);
      setSaved(true);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) window.location.replace("/login");
      else setFailure("Your changes couldn’t be saved. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} aria-busy={pending} className="max-w-[580px] space-y-5 rounded-xl border border-border bg-card p-5 sm:p-7">
      <TextField label="Full name" name="name" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)}
        required maxLength={120} disabled={pending} />
      <TextField label="Email" type="email" value={account.email} readOnly
        description={account.emailVerified ? "Verified" : "Not yet verified"} />
      {!account.emailVerified && <Button asChild variant="outline"><Link href="/verify-email">Verify email</Link></Button>}
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
      {saved && <p role="status" className="text-sm">Profile saved.</p>}
      <div><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save changes"}</Button></div>
    </form>
  );
}
