import { timingSafeEqual } from "node:crypto";

/** HTTP Basic check for Google's calls. Closed unless both env vars are set. */
export function checkGoogleAuth(header: string | undefined) {
  const user = process.env.GOOGLE_PARTNER_USER, pass = process.env.GOOGLE_PARTNER_PASSWORD;
  if (!user || !pass || !header?.startsWith("Basic ")) return false;
  const got = Buffer.from(header.slice(6), "base64");
  const want = Buffer.from(`${user}:${pass}`);
  return got.length === want.length && timingSafeEqual(got, want);
}
