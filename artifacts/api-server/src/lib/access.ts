import { eq } from "drizzle-orm";
import { classesTable, db, learnersTable, subjectsTable, type Learner, type User } from "@workspace/db";
import { HttpError } from "./http";

/**
 * The learners a user may see:
 * admin and accountant - all; learner - self; parent - own children;
 * teacher - learners in their classes, or in a grade they teach a subject to.
 */
export async function visibleLearners(user: User): Promise<Learner[]> {
  if (user.role === "learner") return db.select().from(learnersTable).where(eq(learnersTable.userId, user.id));
  if (user.role === "parent") return db.select().from(learnersTable).where(eq(learnersTable.parentId, user.id));

  const learners = await db.select().from(learnersTable);
  if (user.role === "admin" || user.role === "accountant") return learners;
  if (user.role !== "teacher") return [];

  const classes = await db.select().from(classesTable).where(eq(classesTable.teacherId, user.id));
  const subjects = await db.select().from(subjectsTable).where(eq(subjectsTable.teacherId, user.id));
  const classIds = new Set(classes.map((c) => c.id));
  const grades = new Set(subjects.map((s) => s.grade));
  return learners.filter((l) => (l.classId != null && classIds.has(l.classId)) || grades.has(l.grade));
}

export async function visibleLearnerIds(user: User): Promise<Set<number>> {
  return new Set((await visibleLearners(user)).map((l) => l.id));
}

/** The learner, or 404 if it does not exist or is not this user's business. */
export async function visibleLearner(user: User, learnerId: number): Promise<Learner> {
  const learner = (await visibleLearners(user)).find((l) => l.id === learnerId);
  if (!learner) throw new HttpError(404, "Learner not found");
  return learner;
}
