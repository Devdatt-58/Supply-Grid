import { redirect } from "next/navigation";
import { AccountHeader } from "@/features/auth/components/account-header";
import { requireAccount } from "@/features/auth/server-account";
import { BusinessOnboarding } from "@/features/organizations/business-onboarding";

export default async function BusinessOnboardingPage() {
  const account = await requireAccount();
  if (!account.emailVerified) redirect("/organizations");
  return <><AccountHeader /><BusinessOnboarding /></>;
}
