import { AuthForm } from "@/features/auth/components/auth-form";
import { AuthPanel } from "@/features/auth/components/auth-panel";

export default function Page() {
  return <AuthPanel title="Verify your email" description="Open the verification link sent to your inbox or request a new one."><AuthForm screen="verify" /></AuthPanel>;
}
