import { config } from "../config";
import { httpApi } from "./http";
import { mockApi } from "./mock";
import { furwellApi } from "./furwell";
import type { Api } from "./types";

export const api: Api = config.backend === "furwell" ? furwellApi : config.mode === "live" ? httpApi : mockApi;
export { ApiError } from "./types";
export type { Api } from "./types";
