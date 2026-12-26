import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AccountHeader } from "@/features/auth/components/account-header";

export default function WorkspaceUnavailable() {
  return <>
    <AccountHeader />
    <main id="main-content" className="mx-auto max-w-3xl space-y-4 p-6">
      <h1 className="text-2xl font-bold tracking-tight">Workspace unavailable</h1>
      <p className="text-muted-foreground">This workspace could not be found or your account does not have access.</p>
      <Button asChild><Link href="/organizations" prefetch={false}>Choose a workspace</Link></Button>
    </main>
  </>;
}
