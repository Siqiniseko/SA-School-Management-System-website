import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, timetableTable, classesTable, subjectsTable, usersTable, type TimetableEntry } from "@workspace/db";
import {
  ListTimetableEntriesQueryParams,
  CreateTimetableEntryBody,
  UpdateTimetableEntryParams,
  UpdateTimetableEntryBody,
  DeleteTimetableEntryParams,
} from "@workspace/api-zod";
import { allow } from "../lib/auth";
import { HttpError, parse } from "../lib/http";

const router: IRouter = Router();

export async function formatEntries(entries: TimetableEntry[]) {
  const classes = new Map((await db.select().from(classesTable)).map((c) => [c.id, c.name]));
  const subjects = new Map((await db.select().from(subjectsTable)).map((s) => [s.id, s.name]));
  const teachers = new Map((await db.select().from(usersTable)).map((u) => [u.id, u.fullName]));
  return entries
    .sort((a, b) => a.startTime.localeCompare(b.startTime))
    .map((e) => ({
      ...e,
      className: classes.get(e.classId) ?? null,
      subjectName: subjects.get(e.subjectId) ?? null,
      teacherName: (e.teacherId && teachers.get(e.teacherId)) || null,
      createdAt: e.createdAt.toISOString(),
    }));
}

type Slot = Pick<TimetableEntry, "classId" | "teacherId" | "dayOfWeek" | "startTime" | "endTime" | "room">;

/** Refuse bad times and double bookings of a class, teacher or room. */
async function assertFree(slot: Slot, ignoreId?: number): Promise<void> {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!time.test(slot.startTime) || !time.test(slot.endTime)) throw new HttpError(400, "Enter valid start and end times");
  if (slot.endTime <= slot.startTime) throw new HttpError(400, "The lesson must end after it starts");

  const sameDay = await db.select().from(timetableTable).where(eq(timetableTable.dayOfWeek, slot.dayOfWeek));
  for (const other of sameDay) {
    if (other.id === ignoreId || other.startTime >= slot.endTime || slot.startTime >= other.endTime) continue;
    const clash =
      other.classId === slot.classId
        ? "This class"
        : slot.teacherId && other.teacherId === slot.teacherId
          ? "This teacher"
          : slot.room && other.room?.toLowerCase() === slot.room.toLowerCase()
            ? "This room"
            : null;
    if (clash) {
      throw new HttpError(409, `${clash} already has a lesson on ${slot.dayOfWeek} from ${other.startTime} to ${other.endTime}`);
    }
  }
}

router.get("/timetable", async (req, res): Promise<void> => {
  const { classId, teacherId } = parse(ListTimetableEntriesQueryParams, req.query);
  const entries = (await db.select().from(timetableTable)).filter(
    (e) => (classId == null || e.classId === classId) && (teacherId == null || e.teacherId === teacherId),
  );
  res.json(await formatEntries(entries));
});

router.post("/timetable", allow("admin"), async (req, res): Promise<void> => {
  const data = parse(CreateTimetableEntryBody, req.body);
  const values = { ...data, teacherId: data.teacherId ?? null, room: data.room?.trim() || null };
  await assertFree(values);
  const [entry] = await db.insert(timetableTable).values(values).returning();
  res.status(201).json((await formatEntries([entry]))[0]);
});

router.patch("/timetable/:id", allow("admin"), async (req, res): Promise<void> => {
  const { id } = parse(UpdateTimetableEntryParams, req.params);
  const data = parse(UpdateTimetableEntryBody, req.body);
  const [existing] = await db.select().from(timetableTable).where(eq(timetableTable.id, id));
  if (!existing) throw new HttpError(404, "Timetable entry not found");

  const values = {
    classId: existing.classId,
    subjectId: data.subjectId ?? existing.subjectId,
    teacherId: data.teacherId !== undefined ? data.teacherId : existing.teacherId,
    dayOfWeek: data.dayOfWeek ?? existing.dayOfWeek,
    startTime: data.startTime ?? existing.startTime,
    endTime: data.endTime ?? existing.endTime,
    room: data.room !== undefined ? data.room?.trim() || null : existing.room,
  };
  await assertFree(values, id);
  const [entry] = await db.update(timetableTable).set(values).where(eq(timetableTable.id, id)).returning();
  res.json((await formatEntries([entry]))[0]);
});

router.delete("/timetable/:id", allow("admin"), async (req, res): Promise<void> => {
  const { id } = parse(DeleteTimetableEntryParams, req.params);
  await db.delete(timetableTable).where(eq(timetableTable.id, id));
  res.sendStatus(204);
});

export default router;
