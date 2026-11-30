import type { Context } from "hono";
import type { ZodType } from "zod";

export class HttpError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const notFound = (what = "That") => new HttpError(404, `${what} wasn't found.`, "not_found");

/** Parse + validate a JSON body. Zod issues become one readable 400. */
export async function body<T>(c: Context, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, "Send a JSON body.", "bad_json");
  }
  const r = schema.safeParse(raw);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new HttpError(400, i ? `${i.path.join(".") || "body"}: ${i.message}` : "Invalid request.", "validation");
  }
  return r.data;
}

export function query<T>(c: Context, schema: ZodType<T>): T {
  const r = schema.safeParse(c.req.query());
  if (!r.success) {
    const i = r.error.issues[0];
    throw new HttpError(400, i ? `${i.path.join(".")}: ${i.message}` : "Invalid query.", "validation");
  }
  return r.data;
}

/** Postgres error codes we turn into user-facing conflicts. */
export function pgConflict(e: unknown): HttpError | null {
  const err = e as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const code = err.code ?? err.cause?.code;
  const constraint = err.constraint ?? err.cause?.constraint ?? "";
  if (code === "23P01" && constraint.includes("staff_overlap")) return new HttpError(409, "That time was just taken. Pick another one.", "slot_taken");
  if (code === "23P01" && constraint.includes("unit_overlap")) return new HttpError(409, "That room was just booked. Pick other dates.", "unit_taken");
  if (code === "23505") return new HttpError(409, "That already exists.", "duplicate");
  if (code === "23503") return new HttpError(409, "That's still in use.", "in_use");
  return null;
}
