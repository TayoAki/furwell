import { defineConfig } from "vitest/config";
export default defineConfig({ test: { env: { RATE_LIMIT: "off" }, fileParallelism: false, testTimeout: 30_000, hookTimeout: 60_000 } });
