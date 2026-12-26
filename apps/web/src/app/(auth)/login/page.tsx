import { AuthForm } from "@/features/auth/components/auth-form";
import { AuthPanel } from "@/features/auth/components/auth-panel";

export default function Page() {
  return <AuthPanel title="Welcome back" description="Sign in to your SupplyGrid account."><AuthForm screen="login" /></AuthPanel>;
}
