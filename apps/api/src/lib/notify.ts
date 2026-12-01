/** Outbound email/SMS. Email goes through Resend when RESEND_API_KEY is set; SMS through Twilio when its keys are set. */
export interface Notifier {
  email(to: string, subject: string, text: string): Promise<void>;
  /** `from`: send from this number (a business's own Twilio number) instead of TWILIO_FROM. */
  sms(to: string, text: string, from?: string): Promise<void>;
  /**
   * Which channels really deliver. Missing = both (tests, custom notifiers).
   * sms: texts can go out with no `from` (TWILIO_FROM or a messaging service). smsAccount: Twilio keys are set, so a
   * business's own number works even without a default sender.
   */
  live?: { email: boolean; sms: boolean; smsAccount?: boolean };
}

export const consoleNotifier = (log: (line: string) => void = console.log): Notifier => ({
  async email(to, subject, text) {
    log(`[email] to=${to} subject="${subject}" ${text}`);
  },
  async sms(to, text) {
    log(`[sms] to=${to} ${text}`);
  },
});

export function envNotifier(env = process.env): Notifier {
  const fallback = consoleNotifier();
  return {
    live: {
      email: !!env.RESEND_API_KEY,
      sms: !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && (env.TWILIO_FROM || env.TWILIO_MESSAGING_SERVICE_SID)),
      smsAccount: !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN),
    },
    async email(to, subject, text) {
      if (!env.RESEND_API_KEY) return fallback.email(to, subject, "(email not configured; message hidden)");
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: env.EMAIL_FROM ?? "Furwell <no-reply@furwell.app>", to, subject, text }),
      });
      if (!res.ok) throw new Error(`Email failed (${res.status})`);
    },
    async sms(to, text, from) {
      if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !(from || env.TWILIO_FROM || env.TWILIO_MESSAGING_SERVICE_SID)) return fallback.sms(to, "(sms not configured; message hidden)");
      // A business's own number when there is one; otherwise the platform's messaging service (A2P-registered) or number.
      const sender: Record<string, string> = from ? { From: from } : env.TWILIO_MESSAGING_SERVICE_SID ? { MessagingServiceSid: env.TWILIO_MESSAGING_SERVICE_SID } : { From: env.TWILIO_FROM! };
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
        method: "POST",
        headers: { Authorization: `Basic ${Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ To: to, ...sender, Body: text }),
      });
      if (!res.ok) throw new Error(`SMS failed (${res.status})`);
    },
  };
}
