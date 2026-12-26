import { AccountHeader } from "@/features/auth/components/account-header";
import { requireAccount } from "@/features/auth/server-account";
import { OrganizationSelector } from "@/features/organizations/organization-selector";

export default async function OrganizationsPage() {
  const account = await requireAccount();
  return <><AccountHeader /><OrganizationSelector viewer={account.id} verified={account.emailVerified} /></>;
}
