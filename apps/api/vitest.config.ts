import { defineConfig } from "vitest/config";
export default defineConfig({ test: { env: { RATE_LIMIT: "off", GOOGLE_PARTNER_USER: "google", GOOGLE_PARTNER_PASSWORD: "secret" }, fileParallelism: false, testTimeout: 30_000, hookTimeout: 60_000 } });
