import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { LoginBody } from "@workspace/api-zod";
import { createAuthToken, currentUser, hashPassword, isLegacyHash, requireAuth, verifyPassword } from "../lib/auth";
import { HttpError, parse } from "../lib/http";
import { formatUser } from "./users";

const router: IRouter = Router();

// Slow down password guessing: 10 wrong attempts per username and address, then wait.
const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60 * 1000;
const failures = new Map<string, { count: number; until: number }>();

function assertNotBlocked(key: string): void {
  const now = Date.now();
  if (failures.size > 5000) for (const [k, v] of failures) if (v.until < now) failures.delete(k);
  const entry = failures.get(key);
  if (entry && entry.until < now) failures.delete(key);
  else if (entry && entry.count >= MAX_FAILURES) {
    throw new HttpError(429, "Too many wrong passwords. Please wait 15 minutes and try again.");
  }
}

router.post("/auth/login", async (req, res): Promise<void> => {
  const { username, password } = parse(LoginBody, req.body);
  const key = `${req.ip}|${username.toLowerCase()}`;
  assertNotBlocked(key);

  let [user] = await db.select().from(usersTable).where(eq(usersTable.username, username.trim()));
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    failures.set(key, { count: (failures.get(key)?.count ?? 0) + 1, until: Date.now() + WINDOW_MS });
    throw new HttpError(401, "Invalid username or password");
  }
  failures.delete(key);

  if (isLegacyHash(user.passwordHash)) {
    [user] = await db
      .update(usersTable)
      .set({ passwordHash: await hashPassword(password) })
      .where(eq(usersTable.id, user.id))
      .returning();
  }

  res.json({ user: formatUser(user), token: createAuthToken(user), message: "Login successful" });
});

// Tokens live in the browser, which forgets its copy when logging out.
router.post("/auth/logout", (_req, res): void => {
  res.json({ message: "Logged out successfully" });
});

router.get("/auth/me", requireAuth, (req, res): void => {
  res.json(formatUser(currentUser(req)));
});

export default router;
