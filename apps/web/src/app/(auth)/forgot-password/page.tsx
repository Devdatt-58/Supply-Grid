import { AuthForm } from "@/features/auth/components/auth-form";
import { AuthPanel } from "@/features/auth/components/auth-panel";

export default function Page() {
  return <AuthPanel title="Reset your password" description="Request a secure link to set a new password."><AuthForm screen="forgot" /></AuthPanel>;
}
