"use client";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/$/, "");
const KEY = "furwell-token";

export const session = {
  get: () => (typeof window === "undefined" ? null : window.localStorage.getItem(KEY)),
  set: (t: string) => window.localStorage.setItem(KEY, t),
  clear: () => window.localStorage.removeItem(KEY),
};

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const token = session.get();
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection.");
  }
  if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/auth/")) {
    session.clear();
    // Outside React (any page, any call): a full navigation to sign-in is intended.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.message ?? "Something went wrong.", data.code);
  return data as T;
}

/** Upload an image: ask the API for a presigned URL, PUT the file to the bucket, return the stored URL. */
export async function uploadImage(path: string, file: File, purpose: string) {
  const up = await api<{ uploadUrl: string; headers: Record<string, string>; fileUrl: string }>("POST", path, { purpose, contentType: file.type, size: file.size });
  const put = await fetch(up.uploadUrl, { method: "PUT", headers: up.headers, body: file });
  if (!put.ok) throw new ApiError(put.status, "Upload failed. Try again.");
  return up.fileUrl;
}

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

/** Downloads a file from the API with the session token (CSV exports). */
export async function download(path: string, filename: string) {
  const res = await fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${session.get() ?? ""}` } });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? "Download failed");
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}
