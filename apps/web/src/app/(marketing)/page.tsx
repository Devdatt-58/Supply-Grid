import { Button } from "@/components/ui/button";
import Link from "next/link";

export default function Home() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 bg-background px-6 text-center">
      <h1 className="text-4xl font-bold tracking-tight text-primary sm:text-5xl">
        SupplyGrid
      </h1>

      <p className="max-w-xl text-lg font-medium text-foreground sm:text-xl">
        Intelligent Inventory and Supply Chain Management Platform
      </p>

      <p className="text-sm text-muted-foreground">
        Frontend foundation initialized.
      </p>
      <Button type="button">Explore SupplyGrid</Button>
      <Link href="/health" className="text-sm text-primary underline underline-offset-4">
        Service health
      </Link>
    </div>
  );
}
