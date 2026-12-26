import { AuthForm } from "@/features/auth/components/auth-form";
import { AuthPanel } from "@/features/auth/components/auth-panel";

export default function Page() {
  return <AuthPanel title="Create your account" description="Set up your SupplyGrid account."><AuthForm screen="register" /></AuthPanel>;
}
