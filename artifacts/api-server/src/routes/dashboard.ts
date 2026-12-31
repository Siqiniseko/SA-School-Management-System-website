import { Router, type IRouter, type Request } from "express";
import { eq } from "drizzle-orm";
import {
  db,
  usersTable,
  learnersTable,
  classesTable,
  subjectsTable,
  attendanceTable,
  feesTable,
  paymentsTable,
  timetableTable,
  type AttendanceRecord,
  type Learner,
  type User,
} from "@workspace/db";
import { GetTeacherDashboardParams, GetLearnerDashboardParams, GetParentDashboardParams } from "@workspace/api-zod";
import { visibleLearners } from "../lib/access";
import { allow, assertSelfOrAdmin } from "../lib/auth";
import { schoolToday, schoolWeekday } from "../lib/dates";
import { feeTotals } from "../lib/fees";
import { HttpError, parse } from "../lib/http";
import { learnerProgress } from "./marks";
import { recentNotifications } from "./notifications";
import { formatPayment } from "./payments";
import { formatEntries } from "./timetable";

const router: IRouter = Router();

/** Late learners were still at school, so they count as attending. */
function attendanceRate(records: AttendanceRecord[]): number {
  const attended = records.filter((r) => r.status === "present" || r.status === "late").length;
  return records.length ? Math.round((attended / records.length) * 1000) / 10 : 0;
}

async function dashboardUser(req: Request, userId: number, role: string): Promise<User> {
  assertSelfOrAdmin(req, userId);
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
  if (user?.role !== role) throw new HttpError(404, "User not found");
  return user;
}

async function formatLearner(l: Learner) {
  const [cls] = l.classId ? await db.select().from(classesTable).where(eq(classesTable.id, l.classId)) : [];
  return { ...l, className: cls?.name ?? null, parentName: null, createdAt: l.createdAt.toISOString() };
}

async function recentPayments(learners: Learner[]) {
  const names = new Map(learners.map((l) => [l.id, l.fullName]));
  const payments = await db.select().from(paymentsTable).orderBy(paymentsTable.id);
  return payments
    .filter((p) => names.has(p.learnerId))
    .slice(-5)
    .reverse()
    .map((p) => formatPayment(p, names.get(p.learnerId) ?? null));
}

router.get("/dashboard/admin", allow("admin"), async (_req, res): Promise<void> => {
  const learners = await db.select().from(learnersTable);
  const teachers = await db.select().from(usersTable).where(eq(usersTable.role, "teacher"));
  const today = await db.select().from(attendanceTable).where(eq(attendanceTable.date, schoolToday()));
  const totals = feeTotals(await db.select().from(feesTable));
  const [admin] = await db.select().from(usersTable).where(eq(usersTable.role, "admin"));

  const grades = new Map<string, number>();
  for (const { grade } of learners) grades.set(grade, (grades.get(grade) ?? 0) + 1);
  const gradeNumber = (grade: string) => Number(grade.replace(/\D/g, "")) || 0; // Gr R comes first

  res.json({
    totalLearners: learners.length,
    totalTeachers: teachers.length,
    totalClasses: (await db.select().from(classesTable)).length,
    totalSubjects: (await db.select().from(subjectsTable)).length,
    attendanceToday: attendanceRate(today),
    feesCollected: totals.totalCollected,
    feesOutstanding: totals.totalOutstanding,
    recentNotifications: await recentNotifications(admin),
    gradeDistribution: [...grades]
      .map(([grade, count]) => ({ grade, count }))
      .sort((a, b) => gradeNumber(a.grade) - gradeNumber(b.grade)),
  });
});

router.get("/dashboard/teacher/:userId", async (req, res): Promise<void> => {
  const teacher = await dashboardUser(req, parse(GetTeacherDashboardParams, req.params).userId, "teacher");
  const classes = await db.select().from(classesTable).where(eq(classesTable.teacherId, teacher.id));
  const subjects = await db.select().from(subjectsTable).where(eq(subjectsTable.teacherId, teacher.id));
  const classIds = new Set(classes.map((c) => c.id));
  const learners = (await db.select().from(learnersTable)).filter((l) => l.classId != null && classIds.has(l.classId));
  const learnerIds = new Set(learners.map((l) => l.id));
  const today = await db.select().from(attendanceTable).where(eq(attendanceTable.date, schoolToday()));

  res.json({
    myClasses: classes.map((c) => ({
      ...c,
      teacherName: teacher.fullName,
      learnerCount: learners.filter((l) => l.classId === c.id).length,
      createdAt: c.createdAt.toISOString(),
    })),
    mySubjects: subjects.map((s) => ({ ...s, teacherName: teacher.fullName, createdAt: s.createdAt.toISOString() })),
    totalLearners: learners.length,
    attendanceTodayPct: attendanceRate(today.filter((r) => learnerIds.has(r.learnerId))),
    recentNotifications: await recentNotifications(teacher),
    pendingAssessments: 0,
  });
});

router.get("/dashboard/learner/:userId", async (req, res): Promise<void> => {
  const user = await dashboardUser(req, parse(GetLearnerDashboardParams, req.params).userId, "learner");
  const notifications = await recentNotifications(user);
  const [learner] = await visibleLearners(user);
  if (!learner) {
    res.json({ learner: null, overallAverage: 0, attendancePct: 0, recentMarks: [], notifications, timetableToday: [] });
    return;
  }

  const progress = await learnerProgress(learner);
  const attendance = await db.select().from(attendanceTable).where(eq(attendanceTable.learnerId, learner.id));
  const lessons = learner.classId
    ? await db.select().from(timetableTable).where(eq(timetableTable.classId, learner.classId))
    : [];
  res.json({
    learner: await formatLearner(learner),
    overallAverage: progress.overallAverage,
    attendancePct: attendanceRate(attendance),
    recentMarks: progress.recentMarks,
    notifications,
    timetableToday: await formatEntries(lessons.filter((e) => e.dayOfWeek === schoolWeekday())),
  });
});

router.get("/dashboard/parent/:userId", async (req, res): Promise<void> => {
  const parent = await dashboardUser(req, parse(GetParentDashboardParams, req.params).userId, "parent");
  const children = await visibleLearners(parent);
  const childIds = new Set(children.map((c) => c.id));
  const fees = (await db.select().from(feesTable)).filter((f) => childIds.has(f.learnerId));

  res.json({
    children: await Promise.all(children.map(formatLearner)),
    notifications: await recentNotifications(parent),
    outstandingFees: feeTotals(fees).totalOutstanding,
    recentPayments: await recentPayments(children),
    childrenProgress: await Promise.all(children.map(learnerProgress)),
  });
});

router.get("/dashboard/accountant", allow("admin", "accountant"), async (_req, res): Promise<void> => {
  const fees = await db.select().from(feesTable);
  const totals = feeTotals(fees);
  const terms = [...new Set(fees.map((f) => f.term))].sort();

  res.json({
    totalRevenue: totals.totalFees,
    outstanding: totals.totalOutstanding,
    collectionRate: totals.collectionRate,
    overdueCount: totals.overdueCount,
    recentPayments: await recentPayments(await db.select().from(learnersTable)),
    feesByTerm: terms.map((term) => {
      const t = feeTotals(fees.filter((f) => f.term === term));
      return { term, totalAmount: t.totalFees, collected: t.totalCollected, outstanding: t.totalOutstanding };
    }),
  });
});

export default router;
