import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, notificationsTable, usersTable, type Notification, type User } from "@workspace/db";
import { ListNotificationsQueryParams, CreateNotificationBody, MarkNotificationReadParams } from "@workspace/api-zod";
import { allow, currentUser } from "../lib/auth";
import { HttpError, parse, requireText } from "../lib/http";

const router: IRouter = Router();

/** Addressed to this person, or to their role, or to everyone */
const isFor = (n: Notification, user: User) =>
  n.targetUserId != null ? n.targetUserId === user.id : n.targetRole == null || n.targetRole === user.role;

async function format(notifications: Notification[]) {
  const names = new Map((await db.select().from(usersTable)).map((u) => [u.id, u.fullName]));
  return notifications.map((n) => ({
    ...n,
    senderName: (n.sentBy && names.get(n.sentBy)) || null,
    createdAt: n.createdAt.toISOString(),
  }));
}

/** The newest notices for a user, newest first */
export async function recentNotifications(user: User, limit = 5) {
  const all = await db.select().from(notificationsTable).orderBy(notificationsTable.id);
  const mine = user.role === "admin" ? all : all.filter((n) => isFor(n, user));
  return format(mine.slice(-limit).reverse());
}

router.get("/notifications", async (req, res): Promise<void> => {
  const user = currentUser(req);
  const { unreadOnly } = parse(ListNotificationsQueryParams, req.query);
  const all = await db.select().from(notificationsTable).orderBy(notificationsTable.id);
  res.json(await format(all.filter((n) => (user.role === "admin" || isFor(n, user)) && !(unreadOnly && n.isRead))));
});

router.post("/notifications", allow("admin"), async (req, res): Promise<void> => {
  const data = parse(CreateNotificationBody, req.body);
  const [notification] = await db
    .insert(notificationsTable)
    .values({
      title: requireText(data.title, "Title"),
      message: requireText(data.message, "Message"),
      type: data.type,
      targetRole: data.targetRole ?? null,
      targetUserId: data.targetUserId ?? null,
      sentBy: currentUser(req).id,
    })
    .returning();
  res.status(201).json((await format([notification]))[0]);
});

router.patch("/notifications/:id/read", async (req, res): Promise<void> => {
  const { id } = parse(MarkNotificationReadParams, req.params);
  const [existing] = await db.select().from(notificationsTable).where(eq(notificationsTable.id, id));
  // A notice to a whole role has one shared flag, so one reader must not clear it for everybody.
  if (!existing || existing.targetUserId !== currentUser(req).id) throw new HttpError(404, "Notification not found");
  const [notification] = await db
    .update(notificationsTable)
    .set({ isRead: true })
    .where(eq(notificationsTable.id, id))
    .returning();
  res.json((await format([notification]))[0]);
});

export default router;
