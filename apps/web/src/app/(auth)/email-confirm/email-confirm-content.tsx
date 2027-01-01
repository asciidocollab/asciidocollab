"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { adminApi, ApiError } from "@/lib/api";
import { LinkPasswordForm, UnusableLink } from "../link-password-form";

const UNUSABLE = "This confirmation link is invalid or has expired.";
const TAKEN = "Another account uses this email address by now. Your account keeps its old one.";

/** Props of the form behind the link for a new address. */
interface EmailConfirmContentProperties {
  /** Token from the URL query string; empty when the address has none. */
  token: string;
}

/**
 * Gives the account its new email address once the person has entered the password. A used or expired link, and an
 * address that another account took meanwhile, lead to the account page, where a change can be asked for again.
 */
export function EmailConfirmContent({ token }: EmailConfirmContentProperties) {
  const router = useRouter();
  const [refusal, setRefusal] = useState(token === "" ? UNUSABLE : null);
  const [isLeaving, startLeaving] = useTransition();

  async function confirm(password: string) {
    try {
      await adminApi.confirmEmailChange(token, password);
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== "DUPLICATE_EMAIL") throw error;
      setRefusal(TAKEN);
      return;
    }
    startLeaving(() => router.push("/dashboard/account?confirmed=email"));
  }

  if (refusal !== null) {
    return (
      <UnusableLink
        title="Email not changed"
        description={refusal}
        href="/dashboard/account"
        action="Back to account"
      />
    );
  }

  return (
    <LinkPasswordForm
      title="Confirm your new email"
      description="Enter the password of your account to use this email address from now on."
      action="Confirm new email"
      confirm={confirm}
      isLeaving={isLeaving}
      onUnusableLink={() => setRefusal(UNUSABLE)}
      forgotNote="After a reset, ask for the new email again."
    >
      You did not ask for this? Ignore the email, and nothing changes.
    </LinkPasswordForm>
  );
}
