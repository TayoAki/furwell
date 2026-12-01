/** Outbound email/SMS. Email goes through Resend when RESEND_API_KEY is set; SMS through Twilio when its keys are set. */
export interface Notifier {
  email(to: string, subject: string, text: string): Promise<void>;
  /** `from`: send from this number (a business's own Twilio number) instead of TWILIO_FROM. */
  sms(to: string, text: string, from?: string): Promise<void>;
  /** Which channels really deliver. Missing = both (tests, custom notifiers). */
  live?: { email: boolean; sms: boolean };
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
    live: { email: !!env.RESEND_API_KEY, sms: !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM) },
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
      if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_FROM) return fallback.sms(to, "(sms not configured; message hidden)");
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
        method: "POST",
        headers: { Authorization: `Basic ${Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ To: to, From: from ?? env.TWILIO_FROM, Body: text }),
      });
      if (!res.ok) throw new Error(`SMS failed (${res.status})`);
    },
  };
}
