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
  /**
   * Tells the old address that somebody asked to change it, and what to do if it was not its owner. The notice does
   * not name the new address: it is sent for a taken one as well, which nobody may learn from it.
   *
   * @param to - The address the account has.
   * @returns A promise that resolves once the mail is on its way, without waiting for the delivery.
   */
  sendChangeRequestedNotice(to: string): Promise<void>;
  /**
   * Tells the old address that the account has another one now, and what to do if that was not its owner.
   *
   * @param to - The address the account had.
   * @returns A promise that resolves once the mail is on its way, without waiting for the delivery.
   */
  sendChangedNotice(to: string): Promise<void>;
}
