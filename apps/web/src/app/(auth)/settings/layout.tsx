import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { SignOut } from "@/features/auth/components/sign-out";
import { requireAccount } from "@/features/auth/server-account";

export default async function AccountSettingsLayout({ children }: { children: ReactNode }) {
  await requireAccount();
  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-[1100px] space-y-6 px-4 pb-12 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <nav aria-label="Account settings" className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link href="/settings/profile">My profile</Link></Button>
          <Button asChild variant="outline"><Link href="/settings/security">Security &amp; sessions</Link></Button>
        </nav>
        <SignOut />
      </div>
      {children}
    </main>
  );
}
