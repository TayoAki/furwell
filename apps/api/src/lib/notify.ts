/** Outbound email/SMS. Swap `consoleNotifier` for Resend/Postmark + Twilio in production. */
export interface Notifier {
  email(to: string, subject: string, text: string): Promise<void>;
  sms(to: string, text: string): Promise<void>;
}

export const consoleNotifier = (log: (line: string) => void = console.log): Notifier => ({
  async email(to, subject, text) {
    log(`[email] to=${to} subject="${subject}" ${text}`);
  },
  async sms(to, text) {
    log(`[sms] to=${to} ${text}`);
  },
});
