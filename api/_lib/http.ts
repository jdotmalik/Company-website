import { ZodError } from "zod";
import { ConfigError } from "./env.js";

export interface ApiResponse<T> {
  success: boolean;
  data: T | null;
  error: string | null;
}

export const json = <T>(status: number, body: ApiResponse<T>): Response =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const ok = <T>(data: T): Response => json(200, { success: true, data, error: null });

export const fail = (status: number, error: string): Response =>
  json(status, { success: false, data: null, error });

/** Hard cap on JSON bodies; files never pass through these functions. */
const MAX_BODY_BYTES = 64 * 1024;

export async function readJson(request: Request): Promise<unknown> {
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) throw new HttpError(413, "Request is too large");
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, "Request body must be JSON");
  }
}

/** Caller IP for rate limiting. On Vercel the first x-forwarded-for entry is set by the platform. */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip")?.trim() || "unknown";
}

export class HttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

/** Turns any thrown error into a safe response; details stay in the server log. */
export function toErrorResponse(err: unknown, context: string): Response {
  if (err instanceof HttpError) return fail(err.status, err.message);
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return fail(400, first ? `${first.path.join(".") || "input"}: ${first.message}` : "Invalid input");
  }
  if (err instanceof ConfigError) {
    console.error(`[${context}] configuration error:`, err.message);
    return fail(503, "Onboarding is not configured yet. Please contact HR.");
  }
  console.error(`[${context}] unexpected error:`, err);
  return fail(500, "Something went wrong on our side. Please try again in a few minutes.");
}
