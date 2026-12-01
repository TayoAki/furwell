/** Push notifications via Expo's push service (works for iOS + Android builds). EXPO_ACCESS_TOKEN is optional. */
export interface PushMessage { to: string; title: string; body: string; data?: Record<string, unknown> }
export interface Pusher { send(msgs: PushMessage[]): Promise<{ invalid: string[] }> }

export const expoPusher = (accessToken = process.env.EXPO_ACCESS_TOKEN): Pusher => ({
  async send(msgs) {
    const invalid: string[] = [];
    for (let i = 0; i < msgs.length; i += 100) {
      const chunk = msgs.slice(i, i + 100).map((m) => ({ ...m, sound: "default" }));
      const res = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
        body: JSON.stringify(chunk),
      }).catch(() => null);
      const json = (await res?.json().catch(() => null)) as { data?: { status: string; details?: { error?: string } }[] } | null;
      json?.data?.forEach((t, k) => { if (t.status === "error" && t.details?.error === "DeviceNotRegistered") invalid.push(chunk[k]!.to); });
    }
    return { invalid };
  },
});
