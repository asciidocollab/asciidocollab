"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { authApi, adminApi, ApiError } from "@/lib/api";
import { isAgentAuthorizationPath, isAgentRequestPath, isInternalPath } from "@/lib/redirect";
import { navigateTo } from "@/lib/navigate";

const loginSchema = z.object({
  email: z.email("Please enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});

/** Configuration injected by the server page into the sign-in form. */
interface LoginFormProperties {
  /** Path to redirect to after successful login. Falls back to /dashboard if unsafe. */
  redirectTo: string;
  /** Shows a session-expired notice above the form. */
  showExpiredNotice?: boolean;
}

/**
 * Client-side login form with error and rate-limit feedback.
 */
export function LoginForm({ redirectTo, showExpiredNotice }: LoginFormProperties) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [lockoutMessage, setLockoutMessage] = useState<string | null>(null);
  const [openRegistration, setOpenRegistration] = useState(false);
  // Until the server says otherwise, and also when it cannot be asked.
  const [emailVerificationRequired, setEmailVerificationRequired] = useState(true);
  const [signInFailed, setSignInFailed] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isLeaving, startLeaving] = useTransition();

  const safeRedirect = isInternalPath(redirectTo) ? redirectTo : "/dashboard";
  // An agent's request waits for the confirmation; the page asking for it leads back there.
  const newLinkAddress = isAgentRequestPath(safeRedirect)
    ? `/verify-email-required?redirect=${encodeURIComponent(safeRedirect)}`
    : "/verify-email-required";

  useEffect(() => {
    adminApi.getOpenRegistrationStatus().then((status) => {
      setOpenRegistration(status.openRegistration);
      setEmailVerificationRequired(status.emailVerificationRequired);
    }).catch(() => {});
  }, []);

  async function handleSubmit(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLockoutMessage(null);
    setFieldErrors({});

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const errs = z.flattenError(parsed.error).fieldErrors;
      setFieldErrors({
        email: errs.email?.[0],
        password: errs.password?.[0],
      });
      return;
    }

    setIsSending(true);
    try {
      await authApi.login(email, password);
      // An agent authorization continues on the API: load it in full, not through the app router.
      if (isAgentAuthorizationPath(safeRedirect)) navigateTo(safeRedirect);
      else startLeaving(() => router.push(safeRedirect));
    } catch (error_) {
      setSignInFailed(true);
      if (error_ instanceof ApiError && error_.status === 429) {
        const minutes = error_.retryAfter
          ? Math.ceil(error_.retryAfter / 60)
          : 15;
        setLockoutMessage(
          `Too many failed attempts — please try again in ${minutes} minutes`
        );
      } else {
        setError("Invalid email or password");
      }
    } finally {
      setIsSending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Sign in</CardTitle>
        <CardDescription>Sign in to your account to continue</CardDescription>
      </CardHeader>
      <CardContent>
        {showExpiredNotice && (
          <div className="mb-4 rounded-md border p-3 text-sm border-[hsl(var(--warning-border))] bg-[hsl(var(--warning-bg))] text-[hsl(var(--warning))]">
            Your session has expired. Please sign in again.
          </div>
        )}
        <form onSubmit={handleSubmit} role="form" aria-label="Sign in">
          <div className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="email"
              />
              {fieldErrors.email && (
                <p role="alert" className="text-sm text-destructive">
                  {fieldErrors.email}
                </p>
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
              />
              {fieldErrors.password && (
                <p role="alert" className="text-sm text-destructive">
                  {fieldErrors.password}
                </p>
              )}
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {lockoutMessage && (
              <p role="alert" className="text-sm text-destructive">
                {lockoutMessage}
              </p>
            )}
            <div className="flex items-center justify-end">
              <Link href="/forgot-password" className="text-sm text-muted-foreground hover:underline">
                Forgot password?
              </Link>
            </div>
            <Button type="submit" layout="fill" busy={isSending || isLeaving}>
              {isSending || isLeaving ? "Signing in…" : "Sign in"}
            </Button>
            {openRegistration && (
              <p className="text-center text-sm text-muted-foreground">
                No account?{" "}
                <Link href="/register" className="underline hover:text-foreground">
                  Create an account
                </Link>
              </p>
            )}
            {/* Where nobody can register, hardly anybody needs a new link. It then appears after every failed
                sign-in, whatever the reason, so it does not tell whether an account exists. */}
            {emailVerificationRequired && (openRegistration || signInFailed) && (
              <p className="text-center text-sm text-muted-foreground">
                {openRegistration
                  ? "New here and cannot sign in?"
                  : "Registered but never confirmed your address?"}{" "}
                <Link href={newLinkAddress} className="underline hover:text-foreground">
                  Get a new confirmation link
                </Link>
              </p>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
