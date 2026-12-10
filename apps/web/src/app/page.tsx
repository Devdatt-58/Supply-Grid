import { Button } from "@/components/ui/button";

export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50 px-6 text-center">
      <h1 className="text-4xl font-bold tracking-tight text-[#047857] sm:text-5xl">
        SupplyGrid
      </h1>

      <p className="max-w-xl text-lg font-medium text-slate-900 sm:text-xl">
        Intelligent Inventory and Supply Chain Management Platform
      </p>

      <p className="text-sm text-slate-500">
        Frontend foundation initialized.
      </p>
      <Button type="button">Explore SupplyGrid</Button>
    </main>
  );
}
