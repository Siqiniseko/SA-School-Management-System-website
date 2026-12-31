import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, learnersTable, usersTable, classesTable, type Learner } from "@workspace/db";
import {
  ListLearnersQueryParams,
  CreateLearnerBody,
  GetLearnerParams,
  UpdateLearnerParams,
  UpdateLearnerBody,
  DeleteLearnerParams,
} from "@workspace/api-zod";
import { visibleLearner, visibleLearners } from "../lib/access";
import { allow, currentUser } from "../lib/auth";
import { HttpError, parse, requireText } from "../lib/http";

const router: IRouter = Router();

async function formatLearners(learners: Learner[]) {
  const classes = new Map((await db.select().from(classesTable)).map((c) => [c.id, c.name]));
  const parents = new Map(
    (await db.select().from(usersTable).where(eq(usersTable.role, "parent"))).map((p) => [p.id, p.fullName]),
  );
  return learners.map((l) => ({
    ...l,
    className: (l.classId && classes.get(l.classId)) || null,
    parentName: (l.parentId && parents.get(l.parentId)) || null,
    createdAt: l.createdAt.toISOString(),
  }));
}

/** Check the class and accounts a learner is being linked to. */
async function assertLinks(
  links: { userId?: number | null; parentId?: number | null; classId?: number | null },
  learnerId?: number,
): Promise<{ grade?: string }> {
  if (links.userId) {
    const [account] = await db.select().from(usersTable).where(eq(usersTable.id, links.userId));
    if (account?.role !== "learner") throw new HttpError(400, "The login account must be a learner account");
    const [linked] = await db.select().from(learnersTable).where(eq(learnersTable.userId, links.userId));
    if (linked && linked.id !== learnerId) throw new HttpError(409, `That login already belongs to ${linked.fullName}`);
  }
  if (links.parentId) {
    const [parent] = await db.select().from(usersTable).where(eq(usersTable.id, links.parentId));
    if (parent?.role !== "parent") throw new HttpError(400, "The parent must be a parent account");
  }
  if (!links.classId) return {};
  const [cls] = await db.select().from(classesTable).where(eq(classesTable.id, links.classId));
  if (!cls) throw new HttpError(400, "Class not found");
  return { grade: cls.grade }; // a learner is in the same grade as their class
}

async function assertAdmissionNumberFree(admissionNumber: string, learnerId?: number): Promise<void> {
  const [taken] = await db.select().from(learnersTable).where(eq(learnersTable.admissionNumber, admissionNumber));
  if (taken && taken.id !== learnerId) throw new HttpError(409, `Admission number ${admissionNumber} is already in use`);
}

router.get("/learners", async (req, res): Promise<void> => {
  const { classId, grade } = parse(ListLearnersQueryParams, req.query);
  const learners = (await visibleLearners(currentUser(req))).filter(
    (l) => (classId == null || l.classId === classId) && (grade == null || l.grade === grade),
  );
  res.json(await formatLearners(learners.sort((a, b) => a.id - b.id)));
});

router.post("/learners", allow("admin"), async (req, res): Promise<void> => {
  const data = parse(CreateLearnerBody, req.body);
  const admissionNumber = requireText(data.admissionNumber, "Admission number");
  await assertAdmissionNumberFree(admissionNumber);
  const { grade } = await assertLinks(data);

  const [learner] = await db
    .insert(learnersTable)
    .values({
      admissionNumber,
      fullName: requireText(data.fullName, "Full name"),
      grade: grade ?? requireText(data.grade, "Grade"),
      classId: data.classId ?? null,
      parentId: data.parentId ?? null,
      dateOfBirth: data.dateOfBirth || null,
      gender: data.gender || null,
      userId: data.userId ?? null,
    })
    .returning();
  res.status(201).json((await formatLearners([learner]))[0]);
});

router.get("/learners/:id", async (req, res): Promise<void> => {
  const { id } = parse(GetLearnerParams, req.params);
  res.json((await formatLearners([await visibleLearner(currentUser(req), id)]))[0]);
});

router.patch("/learners/:id", allow("admin"), async (req, res): Promise<void> => {
  const { id } = parse(UpdateLearnerParams, req.params);
  const data = parse(UpdateLearnerBody, req.body);

  const updates: Partial<Learner> = {};
  if (data.admissionNumber != null) {
    updates.admissionNumber = requireText(data.admissionNumber, "Admission number");
    await assertAdmissionNumberFree(updates.admissionNumber, id);
  }
  if (data.fullName != null) updates.fullName = requireText(data.fullName, "Full name");
  if (data.grade != null) updates.grade = requireText(data.grade, "Grade");
  if (data.classId !== undefined) updates.classId = data.classId;
  if (data.parentId !== undefined) updates.parentId = data.parentId;
  if (data.userId !== undefined) updates.userId = data.userId;
  if (data.dateOfBirth !== undefined) updates.dateOfBirth = data.dateOfBirth || null;
  if (data.gender !== undefined) updates.gender = data.gender || null;
  Object.assign(updates, await assertLinks(data, id));
  if (Object.keys(updates).length === 0) throw new HttpError(400, "Nothing to change");

  const [learner] = await db.update(learnersTable).set(updates).where(eq(learnersTable.id, id)).returning();
  if (!learner) throw new HttpError(404, "Learner not found");
  res.json((await formatLearners([learner]))[0]);
});

router.delete("/learners/:id", allow("admin"), async (req, res): Promise<void> => {
  const { id } = parse(DeleteLearnerParams, req.params);
  await db.delete(learnersTable).where(eq(learnersTable.id, id));
  res.sendStatus(204);
});

export default router;
