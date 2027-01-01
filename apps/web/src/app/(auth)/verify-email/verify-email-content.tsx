"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { adminApi } from "@/lib/api";
import { navigateTo } from "@/lib/navigate";
import { isAgentAuthorizationPath } from "@/lib/redirect";
import { LinkPasswordForm, UnusableLink } from "../link-password-form";

/** Props of the form behind a confirmation link. */
interface VerifyEmailContentProperties {
  /** Verification token from the URL query string; empty when the address has none. */
  token: string;
  /** The address of an agent's request to go back to once the address is confirmed, or null. */
  agentAuthorization: string | null;
}

/**
 * Confirms an address with the password of the account and signs the person in. The link alone is not enough,
 * because somebody else may have registered the address. A used or expired link leads to the page for a new one.
 */
export function VerifyEmailContent({ token, agentAuthorization }: VerifyEmailContentProperties) {
  const router = useRouter();
  const [linkUsable, setLinkUsable] = useState(token !== "");
  const [isLeaving, startLeaving] = useTransition();

  async function confirm(password: string) {
    await adminApi.verifyEmail(token, password);
    // An agent authorization continues on the API: load it in full, not through the app router.
    if (agentAuthorization !== null && isAgentAuthorizationPath(agentAuthorization)) navigateTo(agentAuthorization);
    else startLeaving(() => router.push(agentAuthorization ?? "/dashboard"));
  }

  if (!linkUsable) {
    return (
      <UnusableLink
        title="Verification failed"
        description="This verification link has expired or already been used."
        href={agentAuthorization === null ? "/verify-email-required" : `/verify-email-required?redirect=${encodeURIComponent(agentAuthorization)}`}
        action="Get a new confirmation link"
      />
    );
  }

  return (
    <LinkPasswordForm
      title="Confirm your email"
      description="Enter the password you chose when you registered."
      action="Confirm and sign in"
      confirm={confirm}
      isLeaving={isLeaving}
      onUnusableLink={() => setLinkUsable(false)}
    >
      You did not register? Ignore the email, or{" "}
      <Link href="/forgot-password" className="underline hover:text-foreground">reset the password</Link>{" "}
      if you want the account.
    </LinkPasswordForm>
  );
}
