import { config } from "../config";
import { ApiError, type Api } from "./types";

/**
 * REST client for live mode. Endpoints match server/index.ts (the reference backend).
 * Auth: `Authorization: Bearer <token>` from /auth/verify.
 */
async function call<T>(method: string, path: string, opts: { token?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${config.apiUrl}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  } catch {
    throw new ApiError("Can't reach the server. Check your connection and try again.", 0, "network");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError((data as { message?: string }).message ?? "Something went wrong. Try again.", res.status, (data as { code?: string }).code);
  }
  return data as T;
}

const q = (o: Record<string, string | number | null | undefined>) =>
  "?" +
  Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");

export const httpApi: Api = {
  auth: {
    start: (email) => call("POST", "/auth/start", { body: { email } }),
    verify: (email, code) => call("POST", "/auth/verify", { body: { email, code } }),
    me: (token) => call("GET", "/me", { token }),
    updateProfile: (token, patch) => call("PATCH", "/me", { token, body: patch }),
    signOut: (token) => call("POST", "/auth/sign-out", { token }),
  },
  catalog: {
    get: () => call("GET", "/catalog"),
  },
  dogs: {
    list: (token) => call("GET", "/dogs", { token }),
    create: (token, dog) => call("POST", "/dogs", { token, body: dog }),
    update: (token, id, patch) => call("PATCH", `/dogs/${id}`, { token, body: patch }),
    remove: (token, id) => call("DELETE", `/dogs/${id}`, { token }),
  },
  availability: {
    slots: ({ serviceIds: _s, sizes: _z, ...p }) => call("GET", `/availability${q(p)}`),
  },
  appointments: {
    list: (token) => call("GET", "/appointments", { token }),
    create: (token, a) => call("POST", "/appointments", { token, body: a }),
    reschedule: (token, id, start, groomerId) => call("POST", `/appointments/${id}/reschedule`, { token, body: { start, groomerId } }),
    cancel: (token, id) => call("POST", `/appointments/${id}/cancel`, { token }),
    submitIntake: (token, id, form) => call("POST", `/appointments/${id}/intake`, { token, body: form }),
    update: (token, id, patch) => call("PATCH", `/appointments/${id}`, { token, body: patch }),
  },
  waitlist: {
    join: (token, req) => call("POST", "/waitlist", { token, body: req }),
  },
  payments: {
    createPaymentSheet: (token, input) => call("POST", "/payments/payment-sheet", { token, body: input }),
    createSetupSheet: (token) => call("POST", "/payments/setup-sheet", { token }),
    listMethods: (token) => call("GET", "/payments/methods", { token }),
    addDemoMethod: (token, card) => call("POST", "/payments/methods/demo", { token, body: card }),
    removeMethod: (token, id) => call("DELETE", `/payments/methods/${id}`, { token }),
  },
};
