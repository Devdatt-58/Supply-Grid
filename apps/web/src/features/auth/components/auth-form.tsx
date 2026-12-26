"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import {
  authEmailSchema, minPasswordLength, maxPasswordLength, registerSchema, resetPasswordSchema, signInSchema,
} from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { AuthRequestError, submitAuth } from "@/lib/api-client";

type Screen = "login" | "register" | "forgot" | "reset" | "verify";

const actions = {
  login: { route: "sign-in/email", label: "Sign in", schema: signInSchema },
  register: { route: "sign-up/email", label: "Create account", schema: registerSchema },
  forgot: { route: "request-password-reset", label: "Send reset link", schema: authEmailSchema },
  reset: { route: "reset-password", label: "Set new password", schema: resetPasswordSchema },
  verify: { route: "send-verification-email", label: "Resend verification", schema: authEmailSchema },
};

const fieldMessages: Record<string, string> = {
  name: "Enter your full name.",
  email: "Enter a valid email address.",
  password: `Use at least ${minPasswordLength} characters.`,
  newPassword: `Use at least ${minPasswordLength} characters.`,
  confirmPassword: "Enter the same password again.",
};

function errorMessage(error: unknown) {
  if (error instanceof AuthRequestError) {
    if (error.status === 429) return "Too many attempts. Wait a minute and try again.";
    if (error.code === "INVALID_CREDENTIALS") return "The email or password is incorrect.";
    if (error.code === "INVALID_LINK") return "This link has expired or already been used. Request a new link below.";
  }
  return "We couldn’t complete that request. Try again.";
}

export function AuthForm({ screen }: { screen: Screen }) {
  const router = useRouter();
  const queries = useQueryClient();
  const action = actions[screen];
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [hasLink, setHasLink] = useState(false);
  const token = useRef("");
  const busy = useRef(false);

  useEffect(() => {
    if (screen !== "reset" && screen !== "verify") return;
    function readLink() {
      const value = new URLSearchParams(window.location.hash.slice(1)).get("token");
      if (!value) return;
      token.current = value;
      window.history.replaceState(window.history.state, "", window.location.pathname);
      queueMicrotask(() => setHasLink(true));
    }
    window.addEventListener("hashchange", readLink);
    readLink();
    return () => window.removeEventListener("hashchange", readLink);
  }, [screen]);

  async function complete(route: string, values: object) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setFailure("");
    setMessage("");
    try {
      await submitAuth(route, values);
      if (screen === "login" || screen === "register") {
        queries.clear();
        router.replace(screen === "login" ? "/settings/profile" : "/verify-email");
      } else if (route === "verify-email" || screen === "reset") {
        token.current = "";
        setHasLink(false);
        queries.clear();
        setMessage(screen === "reset" ? "Your password was updated. Sign in with your new password." : "Your email is verified. You can sign in.");
      } else {
        setMessage("If an eligible account exists, we’ll send a link. Check your inbox and spam folder.");
      }
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    if (screen === "reset") data.token = token.current;
    setFailure("");
    setMessage("");
    const parsed = action.schema.safeParse(data);
    if (!parsed.success) {
      const fields = Object.fromEntries(parsed.error.issues.map((issue) => {
        const key = String(issue.path[0] ?? "");
        return [key, fieldMessages[key] ?? "Open the link from your email first."];
      }));
      setErrors(fields);
      const first = Object.keys(fields)[0];
      const input = form.elements.namedItem(first);
      if (input instanceof HTMLInputElement) input.focus();
      else setFailure(fields[first]);
      return;
    }
    setErrors({});
    void complete(action.route, parsed.data);
  }

  return (
    <>
      {failure && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{failure}</p>}
      {message && <p role="status" className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">{message}</p>}
      {screen === "verify" && hasLink && (
        <Button size="lg" disabled={pending} onClick={() => void complete("verify-email", { token: token.current })}>
          {pending ? "Working…" : "Verify email"}
        </Button>
      )}
      {(screen !== "reset" || hasLink) && (
        <form onSubmit={submit} noValidate aria-busy={pending} className="space-y-5">
          <fieldset disabled={pending} className="min-w-0 space-y-5">
            {screen === "register" && <TextField label="Full name" name="name" autoComplete="name" maxLength={120} required error={errors.name} />}
            {screen !== "reset" && <TextField label="Email" name="email" type="email" autoComplete="email" maxLength={254} required error={errors.email} />}
            {(screen === "login" || screen === "register") && (
              <TextField label="Password" name="password" type="password" autoComplete={screen === "login" ? "current-password" : "new-password"}
                maxLength={maxPasswordLength} required error={errors.password}
                description={screen === "register" ? `Use at least ${minPasswordLength} characters.` : undefined} />
            )}
            {screen === "reset" && <TextField label="New password" name="newPassword" type="password" autoComplete="new-password"
              maxLength={maxPasswordLength} required error={errors.newPassword} description={`Use at least ${minPasswordLength} characters.`} />}
            {(screen === "register" || screen === "reset") && (
              <TextField label="Confirm password" name="confirmPassword" type="password" autoComplete="new-password"
                maxLength={maxPasswordLength} required error={errors.confirmPassword} />
            )}
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="lg"><Link href="/">Cancel</Link></Button>
              <Button type="submit" size="lg" className="flex-1">{pending ? "Working…" : action.label}<ArrowRight aria-hidden="true" /></Button>
            </div>
          </fieldset>
        </form>
      )}
      {screen === "reset" && !hasLink && !message && <p className="text-sm text-muted-foreground">Open the reset link from your email or request a new one.</p>}
      <nav aria-label="Account options" className="flex flex-wrap gap-2">
        {screen !== "login" && <Button variant="outline" asChild><Link href="/login">Sign in</Link></Button>}
        {screen === "login" && <Button variant="outline" asChild><Link href="/register">Create your account</Link></Button>}
        {["login", "reset"].includes(screen) && <Button variant="outline" asChild><Link href="/forgot-password">Reset your password</Link></Button>}
        {screen === "login" && <Button variant="outline" asChild><Link href="/verify-email">Verify your email</Link></Button>}
      </nav>
    </>
  );
}
