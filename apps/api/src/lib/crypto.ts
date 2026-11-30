import { createHash, randomBytes, randomInt } from "node:crypto";

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");
export const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const newRef = (prefix = "FW") => `${prefix}-${Array.from({ length: 6 }, () => ALPHA[randomInt(0, ALPHA.length)]).join("")}`;
export const slugify = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "business";
