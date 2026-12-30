"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { adminApi } from "@/lib/api";
import { LinkPasswordForm, UnusableLink } from "../link-password-form";

/** Props of the form behind the link for a new address. */
interface EmailConfirmContentProperties {
  /** Token from the URL query string; empty when the address has none. */
  token: string;
}

/**
 * Gives the account its new email address once the person has entered the password. A used or expired link leads to
 * the account page, where the change can be asked for again.
 */
export function EmailConfirmContent({ token }: EmailConfirmContentProperties) {
  const router = useRouter();
  const [linkUsable, setLinkUsable] = useState(token !== "");

  async function confirm(password: string) {
    await adminApi.confirmEmailChange(token, password);
    router.push("/dashboard/account?confirmed=email");
  }

  if (!linkUsable) {
    return (
      <UnusableLink
        title="Email not changed"
        description="This confirmation link is invalid or has expired."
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
      onUnusableLink={() => setLinkUsable(false)}
      forgotNote="After a reset, ask for the new email again."
    >
      You did not ask for this? Ignore the email, and nothing changes.
    </LinkPasswordForm>
  );
}
