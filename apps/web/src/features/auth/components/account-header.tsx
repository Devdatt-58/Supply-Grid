import Link from "next/link";
import { ThemeSwitcher } from "@/components/theme/theme-switcher";

export function AccountHeader() {
  return (
    <header className="mx-auto flex max-w-[1100px] flex-wrap items-center justify-between gap-3 px-4 py-5 sm:px-6">
      <Link href="/" className="inline-flex items-center gap-2.5 rounded-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
        <span aria-hidden="true" className="grid size-8 grid-cols-2 gap-0.5 rounded-md bg-emerald-700 p-1.5">
          <span className="rounded-[2px] bg-white" /><span className="rounded-[2px] bg-white" />
          <span className="rounded-[2px] bg-white" /><span className="rounded-[2px] bg-white" />
        </span>
        SupplyGrid
      </Link>
      <ThemeSwitcher />
    </header>
  );
}
