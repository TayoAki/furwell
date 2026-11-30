import { config } from "../config";
import { httpApi } from "./http";
import { mockApi } from "./mock";
import type { Api } from "./types";

export const api: Api = config.mode === "live" ? httpApi : mockApi;
export { ApiError } from "./types";
export type { Api } from "./types";
