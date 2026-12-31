import crypto from "node:crypto";
import { promisify } from "node:util";
import type { Request, RequestHandler } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable, type User } from "@workspace/db";
import { HttpError } from "./http";
import { logger } from "./logger";

const scrypt = promisify(crypto.scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;

export type Role = "admin" | "teacher" | "learner" | "parent" | "accountant";

// Passwords

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString("hex");
  return `scrypt$${salt}$${(await scrypt(password, salt, 64)).toString("hex")}`;
}

function sameText(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Older accounts have a plain SHA-256 hash; login upgrades them (see routes/auth.ts). */
export function isLegacyHash(stored: string): boolean {
  return !stored.startsWith("scrypt$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (isLegacyHash(stored)) {
    return sameText(crypto.createHash("sha256").update(password).digest("hex"), stored);
  }
  const [, salt, hash] = stored.split("$");
  return sameText((await scrypt(password, salt, 64)).toString("hex"), hash);
}

// Tokens

const TOKEN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

if (!process.env.SESSION_SECRET) {
  logger.warn("SESSION_SECRET is not set: using a random one, so everyone is logged out on each restart.");
}
const secret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");

const sign = (text: string) => crypto.createHmac("sha256", secret).update(text).digest("base64url");

/** Part of every token, so changing a password logs out all other devices. */
const passwordStamp = (user: User) => sign(user.passwordHash).slice(0, 16);

export function createAuthToken(user: User): string {
  const payload = Buffer.from(
    JSON.stringify({ userId: user.id, stamp: passwordStamp(user), exp: Date.now() + TOKEN_MAX_AGE_MS }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

async function userFromToken(req: Request): Promise<User | null> {
  const [scheme, token] = (req.get("authorization") ?? "").split(/\s+/, 2);
  const [payload, signature] = (token ?? "").split(".", 2);
  if (scheme?.toLowerCase() !== "bearer" || !payload || !signature || !sameText(signature, sign(payload))) return null;

  const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
  if (typeof data.userId !== "number" || typeof data.exp !== "number" || data.exp < Date.now()) return null;

  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, data.userId));
  return user && data.stamp === passwordStamp(user) ? user : null;
}

// Middleware

const signedIn = new WeakMap<Request, User>();

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const user = await userFromToken(req);
  if (!user) throw new HttpError(401, "Please log in");
  signedIn.set(req, user);
  next();
};

export function currentUser(req: Request): User {
  const user = signedIn.get(req);
  if (!user) throw new HttpError(401, "Please log in");
  return user;
}

export const allow =
  (...roles: Role[]): RequestHandler =>
  (req, _res, next) => {
    if (!roles.includes(currentUser(req).role as Role)) {
      throw new HttpError(403, "You do not have permission to do this");
    }
    next();
  };

/** For /something/:userId routes: your own, or any if you are an admin. */
export function assertSelfOrAdmin(req: Request, userId: number): void {
  const user = currentUser(req);
  if (user.role !== "admin" && user.id !== userId) {
    throw new HttpError(403, "You do not have permission to do this");
  }
}
