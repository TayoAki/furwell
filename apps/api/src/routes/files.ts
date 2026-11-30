import { Hono } from "hono";
import { z } from "zod";
import type { Deps, Env } from "../context.ts";
import { authed, can, member } from "../lib/auth.ts";
import { body, HttpError } from "../lib/http.ts";
import { ALLOWED_IMAGE_TYPES, MAX_UPLOAD_BYTES, newObjectKey } from "../lib/storage.ts";

const uploadBody = z.object({
  purpose: z.enum(["pet_photo", "report_card", "business_photo", "staff_photo", "vaccine_record"]),
  contentType: z.enum(Object.keys(ALLOWED_IMAGE_TYPES) as [keyof typeof ALLOWED_IMAGE_TYPES, ...(keyof typeof ALLOWED_IMAGE_TYPES)[]]),
  size: z.number().int().positive().max(MAX_UPLOAD_BYTES, "Photos can be up to 10 MB."),
});

/**
 * 1. POST …/uploads → { uploadUrl, headers, fileUrl }
 * 2. PUT the bytes to uploadUrl with those headers (straight to the bucket)
 * 3. Save fileUrl on the pet/report/etc. It resolves through GET /files/<key>.
 */
export function fileRoutes(deps: Deps) {
  const r = new Hono<Env>();
  const api = deps.config.apiUrl.replace(/\/$/, "");

  const issue = async (prefix: string, p: z.infer<typeof uploadBody>) => {
    const key = newObjectKey(`${prefix}/${p.purpose}`, p.contentType);
    const signed = await deps.storage.presignUpload(key, p.contentType, p.size);
    return { uploadUrl: signed.url, headers: signed.headers, key, fileUrl: `${api}/files/${key}`, expiresInSeconds: 600 };
  };

  r.post("/businesses/:businessId/uploads", authed(deps), member(deps), can("clients.view"), async (c) =>
    c.json(await issue(`b/${c.get("business").id}`, await body(c, uploadBody)), 201),
  );

  r.post("/public/me/uploads", authed(deps), async (c) => {
    const p = await body(c, uploadBody);
    if (p.purpose !== "pet_photo" && p.purpose !== "vaccine_record") throw new HttpError(403, "Customers can upload pet photos and vaccine records.", "forbidden");
    return c.json(await issue(`u/${c.get("user").id}`, p), 201);
  });

  /** Keys are unguessable (128-bit). Redirect to a 1-hour signed URL; cache the redirect briefly. */
  r.get("/files/*", async (c) => {
    const key = c.req.path.replace(/^\/files\//, "");
    if (!/^(b|u)\/[0-9a-f-]+\/[a-z_]+\/\d{4}-\d{2}\/[0-9a-f]{32}\.(jpg|png|webp|heic)$/.test(key)) throw new HttpError(404, "Not found.", "not_found");
    c.header("Cache-Control", "private, max-age=1800");
    return c.redirect(await deps.storage.presignDownload(key), 302);
  });

  return r;
}
