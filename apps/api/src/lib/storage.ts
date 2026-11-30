import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomBytes } from "node:crypto";

/**
 * Photo storage on a Railway bucket (S3-compatible, private). Clients upload straight to the bucket
 * with a short-lived presigned PUT; reads go through GET /files/:key, which redirects to a presigned GET.
 */
export interface Storage {
  configured: boolean;
  presignUpload(key: string, contentType: string, maxBytes: number): Promise<{ url: string; headers: Record<string, string> }>;
  presignDownload(key: string): Promise<string>;
}

export const ALLOWED_IMAGE_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic" } as const;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const newObjectKey = (prefix: string, contentType: keyof typeof ALLOWED_IMAGE_TYPES) =>
  `${prefix}/${new Date().toISOString().slice(0, 7)}/${randomBytes(16).toString("hex")}.${ALLOWED_IMAGE_TYPES[contentType]}`;

export function s3Storage(env = process.env): Storage {
  if (!env.S3_ENDPOINT || !env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) return memoryStorage();
  const s3 = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION || "auto",
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
    forcePathStyle: env.S3_URL_STYLE === "path",
  });
  const Bucket = env.S3_BUCKET;
  return {
    configured: true,
    async presignUpload(key, contentType) {
      const url = await getSignedUrl(s3, new PutObjectCommand({ Bucket, Key: key, ContentType: contentType }), { expiresIn: 600 });
      return { url, headers: { "Content-Type": contentType } };
    },
    async presignDownload(key) {
      return getSignedUrl(s3, new GetObjectCommand({ Bucket, Key: key }), { expiresIn: 3600 });
    },
  };
}

/** Local dev / tests: hands back fake URLs so upload flows can be exercised without a bucket. */
export function memoryStorage(): Storage {
  return {
    configured: false,
    async presignUpload(key, contentType) {
      return { url: `https://storage.invalid/upload/${key}`, headers: { "Content-Type": contentType } };
    },
    async presignDownload(key) {
      return `https://storage.invalid/download/${key}`;
    },
  };
}
