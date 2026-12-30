import { isAgentRequestPath } from "@/lib/redirect";
import { VerifyEmailContent } from "./verify-email-content";

/** Properties for the VerifyEmailPage server component. */
interface VerifyEmailPageProperties {
  /** Next.js async search params; `redirect` names an agent's request to go back to. */
  searchParams: Promise<{ token?: string; redirect?: string | string[] }>;
}

/**
 * The page behind the link in a confirmation mail. Opening it changes nothing: the person has to enter their
 * password. An agent's request in the address is kept for afterwards; any other address is dropped.
 */
export default async function VerifyEmailPage({ searchParams }: VerifyEmailPageProperties) {
  const { token, redirect } = await searchParams;
  const agentAuthorization = typeof redirect === "string" && isAgentRequestPath(redirect) ? redirect : null;
  return <VerifyEmailContent token={token ?? ""} agentAuthorization={agentAuthorization} />;
}
