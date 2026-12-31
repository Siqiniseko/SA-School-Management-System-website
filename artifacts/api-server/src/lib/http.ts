import type { ErrorRequestHandler } from "express";
import { logger } from "./logger";

/** Throw this from a route to answer with a clear message. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Issue = { path: PropertyKey[]; message: string };
type Schema<T> = {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: { issues: Issue[] } };
};

/** Validate input, answering 400 with one readable sentence when it is wrong. */
export function parse<T>(schema: Schema<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = issue?.path.join(".");
  throw new HttpError(400, field ? `${field}: ${issue.message}` : "Invalid request");
}

/** A value that must contain text, trimmed. */
export function requireText(value: string | null | undefined, label: string): string {
  const text = value?.trim();
  if (!text) throw new HttpError(400, `${label} is required`);
  return text;
}

/** Links are shown to other people, so only allow web addresses and our own uploads. */
export function safeLink(value: string | null | undefined, label: string): string | null {
  const link = value?.trim();
  if (!link) return null;
  if (/^\/api\/uploads\/[\w./-]+$/.test(link) && !link.includes("..")) return link;
  try {
    if (["http:", "https:"].includes(new URL(link).protocol)) return link;
  } catch {
    // falls through to the error below
  }
  throw new HttpError(400, `${label} must be a full web address starting with https://`);
}

function databaseCode(error: unknown): string | undefined {
  for (let e = error as { code?: unknown; message?: unknown; cause?: unknown } | undefined, i = 0; e && i < 4; i++) {
    if (typeof e.code === "string" && /^\d{2}[\dA-Z]{3}$/.test(e.code)) return e.code;
    // The in-memory development database has no codes
    if (/violates foreign key/.test(String(e.message))) return "23503";
    e = e.cause as typeof e;
  }
  return undefined;
}

export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const code = databaseCode(error);
  if (code === "23505") {
    res.status(409).json({ error: "That already exists. Use a different username, number or code." });
    return;
  }
  if (code === "23503") {
    res.status(409).json({
      error:
        req.method === "DELETE"
          ? "This is still used by other records, so it cannot be deleted."
          : "One of the selected items no longer exists.",
    });
    return;
  }
  const status = (error as { status?: unknown })?.status;
  if (typeof status === "number" && status >= 400 && status < 500) {
    res.status(status).json({ error: status === 413 ? "That file is too large." : "Invalid request" });
    return;
  }
  // The outer database error lists every submitted value, so log only what caused it
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  logger.error({ err: cause, method: req.method, path: req.path }, "Request failed");
  res.status(500).json({ error: "Something went wrong. Please try again." });
};
