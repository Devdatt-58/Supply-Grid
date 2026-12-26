import { AuthForm } from "@/features/auth/components/auth-form";
import { AuthPanel } from "@/features/auth/components/auth-panel";

export default function Page() {
  return <AuthPanel title="Choose a new password" description="Set a new password for your SupplyGrid account."><AuthForm screen="reset" /></AuthPanel>;
}
