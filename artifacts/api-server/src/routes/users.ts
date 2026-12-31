import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable, type User } from "@workspace/db";
import {
  ListUsersQueryParams,
  CreateUserBody,
  GetUserParams,
  UpdateUserParams,
  UpdateUserBody,
  DeleteUserParams,
} from "@workspace/api-zod";
import { allow, assertSelfOrAdmin, createAuthToken, currentUser, hashPassword } from "../lib/auth";
import { HttpError, parse, requireText, safeLink } from "../lib/http";

const router: IRouter = Router();

export function formatUser(user: User) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    profileImageUrl: user.profileImageUrl,
    createdAt: user.createdAt.toISOString(),
  };
}

router.get("/users", allow("admin"), async (req, res): Promise<void> => {
  const { role } = parse(ListUsersQueryParams, req.query);
  const users = await db
    .select()
    .from(usersTable)
    .where(role ? eq(usersTable.role, role) : undefined)
    .orderBy(usersTable.id);
  res.json(users.map(formatUser));
});

router.post("/users", allow("admin"), async (req, res): Promise<void> => {
  const { password, ...rest } = parse(CreateUserBody, req.body);
  const username = requireText(rest.username, "Username");
  const [taken] = await db.select().from(usersTable).where(eq(usersTable.username, username));
  if (taken) throw new HttpError(409, `The username "${username}" is already taken`);

  const [user] = await db
    .insert(usersTable)
    .values({
      username,
      role: rest.role,
      fullName: requireText(rest.fullName, "Full name"),
      email: rest.email?.trim() || null,
      phone: rest.phone?.trim() || null,
      profileImageUrl: safeLink(rest.profileImageUrl, "Photo"),
      passwordHash: await hashPassword(password),
    })
    .returning();
  res.status(201).json(formatUser(user));
});

router.get("/users/:id", async (req, res): Promise<void> => {
  const { id } = parse(GetUserParams, req.params);
  assertSelfOrAdmin(req, id);
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, id));
  if (!user) throw new HttpError(404, "User not found");
  res.json(formatUser(user));
});

router.patch("/users/:id", async (req, res): Promise<void> => {
  const { id } = parse(UpdateUserParams, req.params);
  assertSelfOrAdmin(req, id);
  const data = parse(UpdateUserBody, req.body);

  // A missing field is left alone; null clears an optional one.
  const updates: Partial<User> = {};
  if (data.fullName != null) updates.fullName = requireText(data.fullName, "Full name");
  if (data.email !== undefined) updates.email = data.email?.trim() || null;
  if (data.phone !== undefined) updates.phone = data.phone?.trim() || null;
  if (data.profileImageUrl !== undefined) updates.profileImageUrl = safeLink(data.profileImageUrl, "Photo");
  if (data.password) updates.passwordHash = await hashPassword(data.password);
  if (Object.keys(updates).length === 0) throw new HttpError(400, "Nothing to change");

  const [user] = await db.update(usersTable).set(updates).where(eq(usersTable.id, id)).returning();
  if (!user) throw new HttpError(404, "User not found");

  // Changing your own password ends old logins, so hand this device a new token.
  const token = updates.passwordHash && currentUser(req).id === id ? createAuthToken(user) : undefined;
  res.json({ ...formatUser(user), token });
});

router.delete("/users/:id", allow("admin"), async (req, res): Promise<void> => {
  const { id } = parse(DeleteUserParams, req.params);
  if (id === currentUser(req).id) throw new HttpError(400, "You cannot delete your own account");
  await db.delete(usersTable).where(eq(usersTable.id, id));
  res.sendStatus(204);
});

export default router;
