import { EmailConfirmContent } from "./email-confirm-content";

/** Properties for the EmailConfirmPage server component. */
interface EmailConfirmPageProperties {
  /** Next.js async search params with the token of the link. */
  searchParams: Promise<{ token?: string }>;
}

/**
 * The page behind the link that is sent to a new email address. Opening it changes nothing: the person has to enter
 * the password of the account.
 */
export default async function EmailConfirmPage({ searchParams }: EmailConfirmPageProperties) {
  const { token } = await searchParams;
  return <EmailConfirmContent token={token ?? ""} />;
}
