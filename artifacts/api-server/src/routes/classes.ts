import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, classesTable, usersTable, learnersTable } from "@workspace/db";
import {
  CreateClassBody,
  UpdateClassParams,
  UpdateClassBody,
  DeleteClassParams,
} from "@workspace/api-zod";
import { allow } from "../lib/auth";
import { HttpError, parse, requireText } from "../lib/http";

const router: IRouter = Router();

async function formatClass(cls: typeof classesTable.$inferSelect) {
  let teacherName: string | null = null;
  if (cls.teacherId) {
    const [teacher] = await db.select().from(usersTable).where(eq(usersTable.id, cls.teacherId));
    if (teacher) teacherName = teacher.fullName;
  }

  const learners = await db.select().from(learnersTable).where(eq(learnersTable.classId, cls.id));

  return {
    id: cls.id,
    name: cls.name,
    grade: cls.grade,
    teacherId: cls.teacherId,
    teacherName,
    learnerCount: learners.length,
    createdAt: cls.createdAt.toISOString(),
  };
}

router.get("/classes", async (_req, res): Promise<void> => {
  const classes = await db.select().from(classesTable).orderBy(classesTable.id);
  const formatted = await Promise.all(classes.map(formatClass));
  res.json(formatted);
});

router.post("/classes", allow("admin"), async (req, res): Promise<void> => {
  const parsed = parse(CreateClassBody, req.body);

  const [cls] = await db.insert(classesTable).values({
    name: requireText(parsed.name, "Name"),
    grade: requireText(parsed.grade, "Grade"),
    teacherId: parsed.teacherId ?? null,
  }).returning();

  res.status(201).json(await formatClass(cls));
});

router.patch("/classes/:id", allow("admin"), async (req, res): Promise<void> => {
  const params = parse(UpdateClassParams, req.params);

  const parsed = parse(UpdateClassBody, req.body);

  const updates: Record<string, unknown> = {};
  if (parsed.name != null) updates.name = requireText(parsed.name, "Name");
  if (parsed.grade != null) updates.grade = requireText(parsed.grade, "Grade");
  if (parsed.teacherId !== undefined) updates.teacherId = parsed.teacherId;

  const [cls] = await db.update(classesTable).set(updates).where(eq(classesTable.id, params.id)).returning();
  if (!cls) {
    throw new HttpError(404, "Class not found");
  }

  // Learners are always in the same grade as their class
  if (parsed.grade != null) {
    await db.update(learnersTable).set({ grade: cls.grade }).where(eq(learnersTable.classId, cls.id));
  }

  res.json(await formatClass(cls));
});

router.delete("/classes/:id", allow("admin"), async (req, res): Promise<void> => {
  const params = parse(DeleteClassParams, req.params);

  await db.delete(classesTable).where(eq(classesTable.id, params.id));
  res.sendStatus(204);
});

export default router;
