import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, virtualClassesTable, classesTable, subjectsTable, usersTable, type User, type VirtualClass } from "@workspace/db";
import {
  CreateVirtualClassBody,
  DeleteVirtualClassParams,
  ListVirtualClassesQueryParams,
  UpdateVirtualClassStatusBody,
  UpdateVirtualClassStatusParams,
} from "@workspace/api-zod";
import { visibleLearners } from "../lib/access";
import { allow, currentUser } from "../lib/auth";
import { HttpError, parse, requireText, safeLink } from "../lib/http";

const router: IRouter = Router();

async function format(rows: VirtualClass[]) {
  const teachers = new Map((await db.select().from(usersTable)).map((u) => [u.id, u.fullName]));
  const classes = new Map((await db.select().from(classesTable)).map((c) => [c.id, c.name]));
  const subjects = new Map((await db.select().from(subjectsTable)).map((s) => [s.id, s.name]));
  return rows.map((vc) => ({
    ...vc,
    teacherName: teachers.get(vc.teacherId) ?? null,
    className: (vc.classId && classes.get(vc.classId)) || null,
    subjectName: (vc.subjectId && subjects.get(vc.subjectId)) || null,
    scheduledAt: vc.scheduledAt.toISOString(),
    createdAt: vc.createdAt.toISOString(),
  }));
}

/** Admin: all. Teacher: own. Learner and parent: the learner's class, plus general sessions. */
async function visible(user: User): Promise<VirtualClass[]> {
  const all = await db.select().from(virtualClassesTable).orderBy(virtualClassesTable.id);
  if (user.role === "admin") return all;
  if (user.role === "teacher") return all.filter((vc) => vc.teacherId === user.id);
  const learners = await visibleLearners(user);
  if (user.role === "accountant") return [];
  return all.filter((vc) => vc.classId == null || learners.some((l) => l.classId === vc.classId));
}

async function assertOwn(user: User, id: number): Promise<void> {
  if (!(await visible(user)).some((vc) => vc.id === id)) throw new HttpError(404, "Virtual class not found");
}

router.get("/virtual-classes", async (req, res): Promise<void> => {
  const { teacherId } = parse(ListVirtualClassesQueryParams, req.query);
  const rows = await visible(currentUser(req));
  res.json(await format(rows.filter((vc) => teacherId == null || vc.teacherId === teacherId)));
});

router.post("/virtual-classes", allow("admin", "teacher"), async (req, res): Promise<void> => {
  const user = currentUser(req);
  const data = parse(CreateVirtualClassBody, req.body);
  const meetingUrl = safeLink(data.meetingUrl, "The meeting link");
  if (!meetingUrl?.startsWith("http")) throw new HttpError(400, "A meeting link is required");
  const scheduledAt = new Date(data.scheduledAt);
  if (Number.isNaN(scheduledAt.getTime())) throw new HttpError(400, "Choose a valid date and time");
  const durationMinutes = data.durationMinutes ?? 45;
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 600) {
    throw new HttpError(400, "The length must be between 1 and 600 minutes");
  }

  const [virtualClass] = await db
    .insert(virtualClassesTable)
    .values({
      title: requireText(data.title, "Title"),
      description: data.description?.trim() || null,
      teacherId: user.role === "teacher" ? user.id : data.teacherId,
      classId: data.classId ?? null,
      subjectId: data.subjectId ?? null,
      meetingUrl,
      scheduledAt,
      durationMinutes,
    })
    .returning();
  res.status(201).json((await format([virtualClass]))[0]);
});

router.patch("/virtual-classes/:id/status", allow("admin", "teacher"), async (req, res): Promise<void> => {
  const { id } = parse(UpdateVirtualClassStatusParams, req.params);
  const { status } = parse(UpdateVirtualClassStatusBody, req.body);
  await assertOwn(currentUser(req), id);
  const [virtualClass] = await db
    .update(virtualClassesTable)
    .set({ status })
    .where(eq(virtualClassesTable.id, id))
    .returning();
  res.json((await format([virtualClass]))[0]);
});

router.delete("/virtual-classes/:id", allow("admin", "teacher"), async (req, res): Promise<void> => {
  const { id } = parse(DeleteVirtualClassParams, req.params);
  await assertOwn(currentUser(req), id);
  await db.delete(virtualClassesTable).where(eq(virtualClassesTable.id, id));
  res.sendStatus(204);
});

export default router;
