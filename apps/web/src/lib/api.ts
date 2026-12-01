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
export async function uploadImage(path: string, original: File, purpose: string) {
  const file = await shrink(original);
  const up = await api<{ uploadUrl: string; headers: Record<string, string>; fileUrl: string }>("POST", path, { purpose, contentType: file.type, size: file.size });
  const put = await fetch(up.uploadUrl, { method: "PUT", headers: up.headers, body: file });
  if (!put.ok) throw new ApiError(put.status, "Upload failed. Try again.");
  return up.fileUrl;
}

/**
 * Phone photos are often 4–8 MB. Before upload, resize to at most 1920px on the long side and re-encode as WebP
 * (JPEG where WebP isn't supported), which keeps site pages fast. Anything the browser can't decode is sent as is.
 */
async function shrink(file: File, max = 1920): Promise<File> {
  if (typeof document === "undefined" || !/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 250_000) return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * k);
    canvas.height = Math.round(bmp.height * k);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    for (const type of ["image/webp", "image/jpeg"]) {
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.82));
      if (blob && blob.type === type && blob.size < file.size) return new File([blob], file.name.replace(/\.\w+$/, type === "image/webp" ? ".webp" : ".jpg"), { type });
    }
  } catch { /* fall through: upload the original */ }
  return file;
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
