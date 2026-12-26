import { ProfileForm } from "@/features/auth/components/profile-form";
import { requireAccount } from "@/features/auth/server-account";

export default async function Page() {
  const account = await requireAccount();
  return (
    <section aria-labelledby="profile-title" className="space-y-4">
      <div>
        <h1 id="profile-title" className="text-3xl font-bold tracking-tight">My profile</h1>
        <p className="mt-2 text-sm text-muted-foreground">Manage your account identity and display preferences.</p>
      </div>
      <ProfileForm account={account} />
    </section>
  );
}
