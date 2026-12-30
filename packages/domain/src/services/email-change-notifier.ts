/** Notifier for email address change events. */
export interface EmailChangeNotifier {
  /**
   * Sends a confirmation email to the new address.
   *
   * @param to - The new (pending) email address.
   * @param rawToken - The unhashed confirmation token to embed in the link.
   * @returns A promise that resolves once the mail is on its way. It must not wait for the delivery: only
   *   a free address gets one, so the wait would show in the answer.
   */
  sendConfirmationEmail(to: string, rawToken: string): Promise<void>;
}
