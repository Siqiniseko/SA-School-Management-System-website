import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, marksTable, subjectsTable, type Mark, type User } from "@workspace/db";
import {
  ListMarksQueryParams,
  CreateMarkBody,
  UpdateMarkParams,
  UpdateMarkBody,
  DeleteMarkParams,
  GetLearnerProgressParams,
} from "@workspace/api-zod";
import { visibleLearner, visibleLearners } from "../lib/access";
import { allow, currentUser } from "../lib/auth";
import { HttpError, parse, requireText } from "../lib/http";

const router: IRouter = Router();

const round1 = (n: number) => Math.round(n * 10) / 10;
const average = (values: number[]) => (values.length ? round1(values.reduce((a, b) => a + b, 0) / values.length) : 0);

export async function formatMarks(marks: Mark[], learnerNames: Map<number, string>) {
  const subjects = new Map((await db.select().from(subjectsTable)).map((s) => [s.id, s.name]));
  return marks.map((m) => ({
    ...m,
    learnerName: learnerNames.get(m.learnerId) ?? null,
    subjectName: subjects.get(m.subjectId) ?? null,
    score: Number(m.score),
    maxScore: Number(m.maxScore),
    percentage: Number(m.percentage),
    createdAt: m.createdAt.toISOString(),
  }));
}

/** A learner's averages, overall and per subject */
export async function learnerProgress(learner: { id: number; fullName: string; grade: string }) {
  const rows = await db.select().from(marksTable).where(eq(marksTable.learnerId, learner.id)).orderBy(marksTable.id);
  const marks = await formatMarks(rows, new Map([[learner.id, learner.fullName]]));
  const bySubject = new Map<number, typeof marks>();
  for (const mark of marks) bySubject.set(mark.subjectId, [...(bySubject.get(mark.subjectId) ?? []), mark]);

  return {
    learnerId: learner.id,
    learnerName: learner.fullName,
    grade: learner.grade,
    overallAverage: average(marks.map((m) => m.percentage)),
    subjectAverages: [...bySubject].map(([subjectId, list]) => ({
      subjectId,
      subjectName: list[0].subjectName ?? "Unknown",
      average: average(list.map((m) => m.percentage)),
      term: list[list.length - 1].term,
    })),
    recentMarks: marks.slice(-5).reverse(),
  };
}

function checkScore(score: number, maxScore: number): string {
  if (!(maxScore > 0)) throw new HttpError(400, "The maximum mark must be more than zero");
  if (score < 0 || score > maxScore) throw new HttpError(400, `The mark must be between 0 and ${maxScore}`);
  return round1((score / maxScore) * 100).toString();
}

/** Teachers may only record marks for subjects they teach. */
async function assertTeaches(user: User, subjectId: number) {
  const [subject] = await db.select().from(subjectsTable).where(eq(subjectsTable.id, subjectId));
  if (!subject) throw new HttpError(404, "Subject not found");
  if (user.role === "teacher" && subject.teacherId !== user.id) throw new HttpError(403, "You do not teach this subject");
  return subject;
}

async function ownMark(user: User, id: number): Promise<Mark> {
  const [mark] = await db.select().from(marksTable).where(eq(marksTable.id, id));
  if (!mark) throw new HttpError(404, "Mark not found");
  await assertTeaches(user, mark.subjectId);
  return mark;
}

router.get("/marks/progress/:learnerId", async (req, res): Promise<void> => {
  const { learnerId } = parse(GetLearnerProgressParams, req.params);
  res.json(await learnerProgress(await visibleLearner(currentUser(req), learnerId)));
});

router.get("/marks", async (req, res): Promise<void> => {
  const { learnerId, subjectId, term } = parse(ListMarksQueryParams, req.query);
  const names = new Map((await visibleLearners(currentUser(req))).map((l) => [l.id, l.fullName]));
  const marks = (await db.select().from(marksTable).orderBy(marksTable.id)).filter(
    (m) =>
      names.has(m.learnerId) &&
      (learnerId == null || m.learnerId === learnerId) &&
      (subjectId == null || m.subjectId === subjectId) &&
      (term == null || m.term === term),
  );
  res.json(await formatMarks(marks, names));
});

router.post("/marks", allow("admin", "teacher"), async (req, res): Promise<void> => {
  const user = currentUser(req);
  const data = parse(CreateMarkBody, req.body);
  const subject = await assertTeaches(user, data.subjectId);
  const learner = await visibleLearner(user, data.learnerId);
  if (learner.grade !== subject.grade) {
    throw new HttpError(400, `${learner.fullName} is in ${learner.grade}, but this subject is for ${subject.grade}`);
  }
  if (![1, 2, 3, 4].includes(data.term)) throw new HttpError(400, "The term must be 1 to 4");

  const [mark] = await db
    .insert(marksTable)
    .values({
      learnerId: learner.id,
      subjectId: subject.id,
      assessmentType: data.assessmentType,
      assessmentName: requireText(data.assessmentName, "Assessment name"),
      score: data.score.toString(),
      maxScore: data.maxScore.toString(),
      percentage: checkScore(data.score, data.maxScore),
      term: data.term,
      grade: subject.grade,
      recordedBy: user.id,
    })
    .returning();
  res.status(201).json((await formatMarks([mark], new Map([[learner.id, learner.fullName]])))[0]);
});

router.patch("/marks/:id", allow("admin", "teacher"), async (req, res): Promise<void> => {
  const user = currentUser(req);
  const { id } = parse(UpdateMarkParams, req.params);
  const data = parse(UpdateMarkBody, req.body);
  const existing = await ownMark(user, id);
  const score = data.score ?? Number(existing.score);
  const maxScore = data.maxScore ?? Number(existing.maxScore);

  const [mark] = await db
    .update(marksTable)
    .set({
      score: score.toString(),
      maxScore: maxScore.toString(),
      percentage: checkScore(score, maxScore),
      assessmentName: data.assessmentName?.trim() || existing.assessmentName,
      grade: data.grade ?? existing.grade,
    })
    .where(eq(marksTable.id, id))
    .returning();
  const names = new Map((await visibleLearners(user)).map((l) => [l.id, l.fullName]));
  res.json((await formatMarks([mark], names))[0]);
});

router.delete("/marks/:id", allow("admin", "teacher"), async (req, res): Promise<void> => {
  const { id } = parse(DeleteMarkParams, req.params);
  await ownMark(currentUser(req), id);
  await db.delete(marksTable).where(eq(marksTable.id, id));
  res.sendStatus(204);
});

export default router;
