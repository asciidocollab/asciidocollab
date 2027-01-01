"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminApi } from "@/lib/api";
import { navigateTo } from "@/lib/navigate";

const addressSchema = z.email("Please enter a valid email address");

/** Props of the email-confirmation prompt. */
interface VerifyEmailRequiredContentProperties {
  /** The address of an agent's request to go back to once the address is confirmed, or null. */
  agentAuthorization: string | null;
}

/**
 * Sends a new confirmation link to the address a person enters. An unverified account cannot sign in, so
 * the page works signed out as well, and what it says is the same for every address. When an agent's
 * request brought them here, it says so and offers to continue to that request, which is loaded in full
 * because the API may serve it, not this app.
 */
export function VerifyEmailRequiredContent({ agentAuthorization }: VerifyEmailRequiredContentProperties) {
  const [email, setEmail] = useState("");
  const [touched, setTouched] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [isPending, startTransition] = useTransition();

  const validation = addressSchema.safeParse(email);
  const problem = touched && !validation.success ? z.flattenError(validation.error).formErrors[0] : null;

  function handleSubmit(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (!validation.success) return;

    setSentTo(null);
    setFailed(false);
    startTransition(async () => {
      try {
        await adminApi.resendVerification(email);
        // What comes after an await is a transition only when it says so. Then the answer and the button
        // that can be pressed again appear together.
        startTransition(() => setSentTo(email));
      } catch {
        startTransition(() => setFailed(true));
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Verify your email</CardTitle>
        <CardDescription>
          {agentAuthorization === null
            ? "You need to confirm your email address before you can use your account."
            : "An agent asked to work in your projects. Confirm your email address first, then continue to its request."}{" "}
          Look for our email, or get a new link.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} role="form" aria-label="Get a new confirmation link" noValidate>
          <div className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                onBlur={() => setTouched(true)}
                aria-invalid={problem !== null}
                autoComplete="email"
              />
              {problem !== null && (
                <p role="alert" className="text-sm text-destructive">{problem}</p>
              )}
            </div>
            {failed && (
              <p role="alert" className="text-sm text-destructive">
                The link could not be sent. Please try again later.
              </p>
            )}
            <Button
              type="submit"
              layout="fill"
              busy={isPending}
              disabledReason={!validation.success && "Enter your email address first"}
            >
              {isPending ? "Sending…" : "Send a new link"}
            </Button>
          </div>
        </form>
        <div role="status">
          {sentTo !== null && (
            <div className="mt-4 space-y-1 text-sm text-muted-foreground">
              <p>
                If <strong>{sentTo}</strong> has an account that is waiting for confirmation, a new link is on its way.
              </p>
              <p>
                No email? Your address may be confirmed already:{" "}
                <Link href="/login" className="underline">sign in</Link> or{" "}
                <Link href="/forgot-password" className="underline">reset your password</Link>.
              </p>
            </div>
          )}
        </div>
        {agentAuthorization !== null && (
          <div className="mt-4">
            <Button
              variant="outline"
              layout="fill"
              tooltip="Once you have confirmed your email address"
              onClick={() => navigateTo(agentAuthorization)}
            >
              Continue to the agent&apos;s request
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
