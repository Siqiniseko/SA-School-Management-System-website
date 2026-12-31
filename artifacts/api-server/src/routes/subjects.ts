import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, subjectsTable, usersTable } from "@workspace/db";
import {
  CreateSubjectBody,
  UpdateSubjectParams,
  UpdateSubjectBody,
  DeleteSubjectParams,
} from "@workspace/api-zod";
import { allow } from "../lib/auth";
import { HttpError, parse, requireText } from "../lib/http";

const router: IRouter = Router();

async function formatSubject(sub: typeof subjectsTable.$inferSelect) {
  let teacherName: string | null = null;
  if (sub.teacherId) {
    const [teacher] = await db.select().from(usersTable).where(eq(usersTable.id, sub.teacherId));
    if (teacher) teacherName = teacher.fullName;
  }

  return {
    id: sub.id,
    name: sub.name,
    code: sub.code,
    grade: sub.grade,
    teacherId: sub.teacherId,
    teacherName,
    createdAt: sub.createdAt.toISOString(),
  };
}

router.get("/subjects", async (_req, res): Promise<void> => {
  const subjects = await db.select().from(subjectsTable).orderBy(subjectsTable.id);
  const formatted = await Promise.all(subjects.map(formatSubject));
  res.json(formatted);
});

router.post("/subjects", allow("admin"), async (req, res): Promise<void> => {
  const parsed = parse(CreateSubjectBody, req.body);

  const [sub] = await db.insert(subjectsTable).values({
    name: requireText(parsed.name, "Name"),
    code: requireText(parsed.code, "Code"),
    grade: requireText(parsed.grade, "Grade"),
    teacherId: parsed.teacherId ?? null,
  }).returning();

  res.status(201).json(await formatSubject(sub));
});

router.patch("/subjects/:id", allow("admin"), async (req, res): Promise<void> => {
  const params = parse(UpdateSubjectParams, req.params);

  const parsed = parse(UpdateSubjectBody, req.body);

  const updates: Record<string, unknown> = {};
  if (parsed.name != null) updates.name = requireText(parsed.name, "Name");
  if (parsed.code != null) updates.code = requireText(parsed.code, "Code");
  if (parsed.grade != null) updates.grade = requireText(parsed.grade, "Grade");
  if (parsed.teacherId !== undefined) updates.teacherId = parsed.teacherId;

  const [sub] = await db.update(subjectsTable).set(updates).where(eq(subjectsTable.id, params.id)).returning();
  if (!sub) {
    throw new HttpError(404, "Subject not found");
  }

  res.json(await formatSubject(sub));
});

router.delete("/subjects/:id", allow("admin"), async (req, res): Promise<void> => {
  const params = parse(DeleteSubjectParams, req.params);

  await db.delete(subjectsTable).where(eq(subjectsTable.id, params.id));
  res.sendStatus(204);
});

export default router;
