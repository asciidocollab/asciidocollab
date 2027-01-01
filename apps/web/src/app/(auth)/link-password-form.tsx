"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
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
import { ApiError } from "@/lib/api";

/** Props of the form behind a mailed link. */
interface LinkPasswordFormProperties {
  /** Heading of the card, and the name of the form. */
  title: string;
  /** Which password to enter. */
  description: string;
  /** Text of the button. */
  action: string;
  /**
   * Sends the password; fails with an `ApiError` when the server refuses.
   *
   * @param password - What the person entered.
   * @returns Resolves once confirmed.
   */
  confirm: (password: string) => Promise<void>;
  /** Whether the next page is on its way, which keeps the button busy. */
  isLeaving: boolean;
  /** Called when the server says that the link is used or expired. */
  onUnusableLink: () => void;
  /** What a new password means for the link, said next to the way to one. */
  forgotNote?: string;
  /** What people should do who did not ask for the mail. */
  children: ReactNode;
}

/**
 * Says why an attempt failed, for every failure that leaves the link usable.
 *
 * @param error - What the request failed with.
 * @returns A sentence for the person.
 */
function problemOf(error: unknown): string {
  if (!(error instanceof ApiError)) return "Something went wrong. Please try again.";
  if (error.status === 429) {
    const minutes = Math.ceil((error.retryAfter ?? 3600) / 60);
    return `Too many attempts. Please try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
  }
  if (error.code === "INVALID_PASSWORD") return "This is not the password of the account.";
  if (error.code === "UNAUTHORIZED") return error.message;
  return "Something went wrong. Please try again.";
}

/**
 * Asks for the password of the account on the page behind a mailed link. Opening such a link changes nothing, because
 * programs that check mail open links as well. A wrong password keeps the form for another try.
 */
export function LinkPasswordForm({ title, description, action, confirm, isLeaving, onUnusableLink, forgotNote, children }: LinkPasswordFormProperties) {
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  async function handleSubmit(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password === "") {
      setProblem("Password is required");
      return;
    }
    setProblem(null);
    setIsSending(true);
    try {
      await confirm(password);
    } catch (error) {
      if (error instanceof ApiError && error.code === "INVALID_TOKEN") onUnusableLink();
      else setProblem(problemOf(error));
    } finally {
      setIsSending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} role="form" aria-label={title} noValidate>
          <div className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                aria-invalid={problem !== null}
                aria-describedby={problem === null ? undefined : "password-problem"}
                autoComplete="current-password"
              />
              {problem !== null && (
                <p id="password-problem" role="alert" className="text-sm text-destructive">{problem}</p>
              )}
            </div>
            <div className="flex flex-col items-end gap-1">
              <Link href="/forgot-password" className="text-sm text-muted-foreground hover:underline">
                Forgot your password?
              </Link>
              {forgotNote !== undefined && <p className="text-sm text-muted-foreground">{forgotNote}</p>}
            </div>
            <Button type="submit" layout="fill" busy={isSending || isLeaving}>
              {isSending || isLeaving ? "Confirming…" : action}
            </Button>
            <p className="text-sm text-muted-foreground">{children}</p>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** Props of the card for a link that cannot be used. */
interface UnusableLinkProperties {
  /** Heading of the card. */
  title: string;
  /** What is wrong with the link. */
  description: string;
  /** Where to go on. */
  href: string;
  /** Text of the way on. */
  action: string;
}

/** Says that a mailed link is used or expired, and leads to where a new one can be asked for. */
export function UnusableLink({ title, description, href, action }: UnusableLinkProperties) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button asChild variant="outline">
          <Link href={href}>{action}</Link>
        </Button>
      </CardContent>
    </Card>
  );
}
