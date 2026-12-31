import { Router, type IRouter } from "express";
import { eq, sql } from "drizzle-orm";
import { db, feesTable, learnersTable, paymentsTable, type Fee } from "@workspace/db";
import {
  ListFeesQueryParams,
  CreateFeeRecordBody,
  UpdateFeeRecordParams,
  UpdateFeeRecordBody,
  DeleteFeeRecordParams,
} from "@workspace/api-zod";
import { visibleLearners } from "../lib/access";
import { allow, currentUser } from "../lib/auth";
import { isDate } from "../lib/dates";
import { feeFigures, feeTotals } from "../lib/fees";
import { HttpError, parse, requireText } from "../lib/http";

const router: IRouter = Router();
const office = allow("admin", "accountant");

const formatFee = (fee: Fee, learnerName: string | null) => ({
  ...fee,
  ...feeFigures(fee),
  learnerName,
  createdAt: fee.createdAt.toISOString(),
});

function cents(value: number): string {
  if (!Number.isInteger(value) || value <= 0) throw new HttpError(400, "Enter an amount greater than zero");
  return value.toString();
}

function dueDate(value: string): string {
  const date = value.slice(0, 10);
  if (!isDate(date)) throw new HttpError(400, "Choose a valid due date");
  return date;
}

router.get("/fees/summary", office, async (_req, res): Promise<void> => {
  const fees = await db.select().from(feesTable);
  const { overdueCount: _count, ...totals } = feeTotals(fees);
  const owing = new Set(fees.filter((f) => feeFigures(f).outstandingBalance > 0).map((f) => f.learnerId));
  res.json({ ...totals, learnersWithOutstanding: owing.size });
});

router.get("/fees", allow("admin", "accountant", "parent", "learner"), async (req, res): Promise<void> => {
  const { learnerId, status } = parse(ListFeesQueryParams, req.query);
  const names = new Map((await visibleLearners(currentUser(req))).map((l) => [l.id, l.fullName]));
  const fees = await db.select().from(feesTable).orderBy(feesTable.id);
  res.json(
    fees
      .filter((f) => names.has(f.learnerId) && (learnerId == null || f.learnerId === learnerId))
      .map((f) => formatFee(f, names.get(f.learnerId) ?? null))
      .filter((f) => status == null || f.status === status),
  );
});

router.post("/fees", office, async (req, res): Promise<void> => {
  const data = parse(CreateFeeRecordBody, req.body);
  const [learner] = await db.select().from(learnersTable).where(eq(learnersTable.id, data.learnerId));
  if (!learner) throw new HttpError(404, "Learner not found");

  const [fee] = await db
    .insert(feesTable)
    .values({
      learnerId: learner.id,
      description: requireText(data.description, "Description"),
      totalAmount: cents(data.totalAmount),
      dueDate: dueDate(data.dueDate),
      term: data.term,
      year: data.year,
    })
    .returning();
  res.status(201).json(formatFee(fee, learner.fullName));
});

router.patch("/fees/:id", office, async (req, res): Promise<void> => {
  const { id } = parse(UpdateFeeRecordParams, req.params);
  const data = parse(UpdateFeeRecordBody, req.body);
  const [existing] = await db.select().from(feesTable).where(eq(feesTable.id, id));
  if (!existing) throw new HttpError(404, "Fee record not found");

  const updates: Partial<Fee> = {};
  if (data.description != null) updates.description = requireText(data.description, "Description");
  if (data.dueDate != null) updates.dueDate = dueDate(data.dueDate);
  if (data.totalAmount != null) {
    updates.totalAmount = cents(data.totalAmount);
    if (data.totalAmount < Number(existing.amountPaid)) {
      throw new HttpError(400, "The total cannot be less than what has already been paid");
    }
  }
  if (Object.keys(updates).length === 0) throw new HttpError(400, "Nothing to change");

  const [fee] = await db.update(feesTable).set(updates).where(eq(feesTable.id, id)).returning();
  const [learner] = await db.select().from(learnersTable).where(eq(learnersTable.id, fee.learnerId));
  res.json(formatFee(fee, learner?.fullName ?? null));
});

router.delete("/fees/:id", office, async (req, res): Promise<void> => {
  const { id } = parse(DeleteFeeRecordParams, req.params);
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)` })
    .from(paymentsTable)
    .where(eq(paymentsTable.feeId, id));
  if (Number(count) > 0) throw new HttpError(409, "This fee has payments, so it cannot be deleted");
  await db.delete(feesTable).where(eq(feesTable.id, id));
  res.sendStatus(204);
});

export default router;
