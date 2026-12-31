import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import { db, attendanceTable, classesTable, type AttendanceRecord, type User } from "@workspace/db";
import { ListAttendanceQueryParams, GetAttendanceSummaryQueryParams, RecordAttendanceBody } from "@workspace/api-zod";
import { visibleLearner, visibleLearners } from "../lib/access";
import { allow, currentUser } from "../lib/auth";
import { isDate, schoolToday } from "../lib/dates";
import { HttpError, parse } from "../lib/http";

const router: IRouter = Router();

async function findRecords(user: User, filter: { learnerId?: number | null; classId?: number | null; date?: string | null }) {
  const names = new Map((await visibleLearners(user)).map((l) => [l.id, l.fullName]));
  const records = await db.select().from(attendanceTable).orderBy(attendanceTable.id);
  return records
    .filter(
      (r) =>
        names.has(r.learnerId) &&
        (filter.learnerId == null || r.learnerId === filter.learnerId) &&
        (filter.classId == null || r.classId === filter.classId) &&
        (filter.date == null || r.date === filter.date),
    )
    .map((r) => format(r, names.get(r.learnerId) ?? null));
}

const format = (record: AttendanceRecord, learnerName: string | null) => ({
  ...record,
  learnerName,
  createdAt: record.createdAt.toISOString(),
});

router.get("/attendance/summary", async (req, res): Promise<void> => {
  const records = await findRecords(currentUser(req), parse(GetAttendanceSummaryQueryParams, req.query));
  const count = (status: string) => records.filter((r) => r.status === status).length;
  const [totalDays, presentDays, lateDays] = [records.length, count("present"), count("late")];
  res.json({
    totalDays,
    presentDays,
    absentDays: count("absent"),
    lateDays,
    excusedDays: count("excused"),
    attendancePercentage: totalDays ? Math.round(((presentDays + lateDays) / totalDays) * 1000) / 10 : 0,
  });
});

router.get("/attendance", async (req, res): Promise<void> => {
  res.json(await findRecords(currentUser(req), parse(ListAttendanceQueryParams, req.query)));
});

router.post("/attendance", allow("admin", "teacher"), async (req, res): Promise<void> => {
  const user = currentUser(req);
  const data = parse(RecordAttendanceBody, req.body);
  if (!isDate(data.date)) throw new HttpError(400, "Choose a valid date");
  if (data.date > schoolToday()) throw new HttpError(400, "Attendance cannot be recorded for a future date");

  const learner = await visibleLearner(user, data.learnerId);
  if (user.role === "teacher") {
    const [cls] = learner.classId
      ? await db.select().from(classesTable).where(eq(classesTable.id, learner.classId))
      : [];
    if (cls?.teacherId !== user.id) throw new HttpError(403, "Only the class teacher can record this learner's attendance");
  }

  // One record per learner per day: saving again corrects it.
  const values = {
    classId: data.classId ?? learner.classId,
    status: data.status,
    remarks: data.remarks?.trim() || null,
    recordedBy: user.id,
  };
  const sameDay = and(eq(attendanceTable.learnerId, learner.id), eq(attendanceTable.date, data.date));
  let [record] = await db.update(attendanceTable).set(values).where(sameDay).returning();
  if (!record) {
    [record] = await db.insert(attendanceTable).values({ ...values, learnerId: learner.id, date: data.date }).returning();
  }
  res.status(201).json(format(record, learner.fullName));
});

export default router;
