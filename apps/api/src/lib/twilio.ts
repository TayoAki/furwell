/**
 * Phone numbers for businesses, bought on the platform's Twilio account. Each number's texts and calls point at
 * Furwell's webhooks, so replies land in that business's inbox and missed calls get a text back.
 * Needs TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN. With TWILIO_MESSAGING_SERVICE_SID (your A2P 10DLC-registered
 * messaging service) each new number is added to it, which US carriers require for business texting.
 */
export interface AvailableNumber { phoneNumber: string; friendlyName: string; locality: string | null; region: string | null }

export interface PhoneProvider {
  search(q: { areaCode?: string; nearZip?: string }): Promise<AvailableNumber[]>;
  buy(phoneNumber: string, hooks: { sms: string; voice: string }, label: string): Promise<{ sid: string; phoneNumber: string }>;
  release(sid: string): Promise<void>;
  /** Checks the keys work. */
  account(): Promise<{ ok: boolean; name?: string; error?: string }>;
}

export function twilioPhones(sid: string, token: string, messagingService?: string): PhoneProvider {
  const auth = `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`;
  const call = async (method: string, url: string, form?: Record<string, string>) => {
    const res = await fetch(url, { method, headers: { Authorization: auth, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) }, body: form ? new URLSearchParams(form) : undefined });
    if (res.status === 204) return null;
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Twilio: ${json.message ?? res.status}`);
    return json as any;
  };
  const base = `https://api.twilio.com/2010-04-01/Accounts/${sid}`;
  return {
    async search(q) {
      const params = new URLSearchParams({ SmsEnabled: "true", VoiceEnabled: "true", PageSize: "10" });
      if (q.areaCode) params.set("AreaCode", q.areaCode);
      if (q.nearZip) params.set("InPostalCode", q.nearZip);
      const r = await call("GET", `${base}/AvailablePhoneNumbers/US/Local.json?${params}`);
      return (r.available_phone_numbers ?? []).map((n: any) => ({ phoneNumber: n.phone_number, friendlyName: n.friendly_name, locality: n.locality ?? null, region: n.region ?? null }));
    },
    async buy(phoneNumber, hooks, label) {
      const n = await call("POST", `${base}/IncomingPhoneNumbers.json`, { PhoneNumber: phoneNumber, FriendlyName: label.slice(0, 64), SmsUrl: hooks.sms, SmsMethod: "POST", VoiceUrl: hooks.voice, VoiceMethod: "POST" });
      if (messagingService) await call("POST", `https://messaging.twilio.com/v1/Services/${messagingService}/PhoneNumbers`, { PhoneNumberSid: n.sid }).catch((e) => console.error("[twilio] add to messaging service", e));
      return { sid: n.sid, phoneNumber: n.phone_number };
    },
    async release(numberSid) { await call("DELETE", `${base}/IncomingPhoneNumbers/${numberSid}.json`); },
    async account() {
      try { const a = await call("GET", `${base}.json`); return { ok: a.status === "active", name: a.friendly_name, error: a.status === "active" ? undefined : `Account is ${a.status}` }; }
      catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
    },
  };
}

export const envPhones = (env = process.env) => (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN ? twilioPhones(env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN, env.TWILIO_MESSAGING_SERVICE_SID) : undefined);

/** In-memory numbers for tests and demos. */
export function fakePhones(): PhoneProvider & { owned: Map<string, { phoneNumber: string; hooks: { sms: string; voice: string } }> } {
  const owned = new Map<string, { phoneNumber: string; hooks: { sms: string; voice: string } }>();
  let n = 0;
  return {
    owned,
    async search(q) {
      const area = q.areaCode ?? "512";
      return [1, 2, 3].map((i) => ({ phoneNumber: `+1${area}555${String(100 + i + n * 3).padStart(4, "0")}`, friendlyName: `(${area}) 555-${String(100 + i + n * 3).padStart(4, "0")}`, locality: "Austin", region: "TX" }));
    },
    async buy(phoneNumber, hooks) { const sid = `PN${++n}`; owned.set(sid, { phoneNumber, hooks }); return { sid, phoneNumber }; },
    async release(sid) { owned.delete(sid); },
    async account() { return { ok: true, name: "Test account" }; },
  };
}
