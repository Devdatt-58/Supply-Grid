import type { ReactNode } from "react";

export function AuthPanel({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-[1100px] px-4 pb-12 sm:px-6">
      <div className="overflow-hidden rounded-[18px] border border-border bg-card md:grid md:grid-cols-2">
        <aside className="hidden min-h-[500px] flex-col justify-between gap-10 bg-emerald-900 p-10 text-white md:flex">
          <span className="text-xl font-bold">SupplyGrid</span>
          <div className="space-y-3">
            <p className="text-3xl font-bold tracking-tight lg:text-4xl">Know what to do next.</p>
            <p className="text-sm leading-6 text-emerald-50">One connected workspace for purchasing, stock and intelligent decisions.</p>
          </div>
          <span aria-hidden="true" />
        </aside>
        <section aria-labelledby="auth-title" className="space-y-6 p-5 sm:p-8 lg:p-10">
          <div className="space-y-2">
            <h1 id="auth-title" className="text-3xl font-bold tracking-tight">{title}</h1>
            <p className="text-sm leading-6 text-muted-foreground">{description}</p>
          </div>
          {children}
        </section>
      </div>
    </main>
  );
}
