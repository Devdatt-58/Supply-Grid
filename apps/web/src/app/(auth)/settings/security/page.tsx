import Link from "next/link";
import { Button } from "@/components/ui/button";
import { SessionTable } from "@/features/auth/components/session-table";
import { requireAccount } from "@/features/auth/server-account";

export default async function Page() {
  await requireAccount();
  return (
    <section aria-labelledby="security-title" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 id="security-title" className="text-3xl font-bold tracking-tight">Security &amp; sessions</h1>
          <p className="mt-2 text-sm text-muted-foreground">Manage your password and active sessions.</p>
        </div>
        <Button asChild variant="outline"><Link href="/forgot-password">Reset password</Link></Button>
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <h2 className="px-5 py-4 text-lg font-semibold">Active sessions</h2>
        <SessionTable />
      </div>
    </section>
  );
}
