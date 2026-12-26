import { Boxes } from "lucide-react";
import Link from "next/link";
import { ThemeSwitcher } from "@/components/theme/theme-switcher";
import { Button } from "@/components/ui/button";

export function PublicHeader() {
  return (
    <header className="border-b border-border bg-background text-foreground">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="inline-flex items-center gap-2 rounded-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Boxes aria-hidden="true" className="size-5 shrink-0 text-primary" />
          SupplyGrid
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <Button asChild variant="outline"><Link href="/login">Sign in</Link></Button>
          <ThemeSwitcher />
        </div>
      </div>
    </header>
  );
}
