/** Notifier for password reset events. */
export interface PasswordResetNotifier {
  /**
   * Sends a password reset email to the user.
   *
   * @param to - Recipient email address.
   * @param rawToken - The unhashed reset token to embed in the link.
   * @returns A promise that resolves once the mail is on its way. It must not wait for the delivery: only
   *   existing accounts get one, so the wait would show in the answer.
   */
  sendResetEmail(to: string, rawToken: string): Promise<void>;
}
