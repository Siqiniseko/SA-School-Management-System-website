import crypto from "node:crypto";
import { Router, type IRouter } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, paymentsTable, feesTable, learnersTable, type Payment } from "@workspace/db";
import {
  ListPaymentsQueryParams,
  ProcessPaymentBody,
  GetPaymentReceiptParams,
  UpdatePaymentStatusBody,
  UpdatePaymentStatusParams,
} from "@workspace/api-zod";
import { visibleLearner, visibleLearners } from "../lib/access";
import { allow, currentUser } from "../lib/auth";
import { feeFigures } from "../lib/fees";
import { HttpError, parse } from "../lib/http";

const router: IRouter = Router();

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const formatPayment = (p: Payment, learnerName: string | null) => ({
  ...p,
  learnerName,
  amount: Number(p.amount),
  processedAt: p.processedAt?.toISOString() ?? null,
  createdAt: p.createdAt.toISOString(),
});

/** Add money to a fee. The database refuses to go over the total, even if two people save at once. */
async function creditFee(tx: Tx, feeId: number, amount: number): Promise<void> {
  const [fee] = await tx
    .update(feesTable)
    .set({ amountPaid: sql`${feesTable.amountPaid} + ${amount.toString()}::numeric` })
    .where(and(eq(feesTable.id, feeId), sql`${feesTable.amountPaid} + ${amount.toString()}::numeric <= ${feesTable.totalAmount}`))
    .returning();
  if (!fee) throw new HttpError(400, "Payment amount cannot exceed outstanding balance");
  await tx.update(feesTable).set({ status: feeFigures(fee).status }).where(eq(feesTable.id, feeId));
}

router.get("/payments/:id/receipt", async (req, res): Promise<void> => {
  const { id } = parse(GetPaymentReceiptParams, req.params);
  const user = currentUser(req);
  if (user.role === "teacher") throw new HttpError(403, "You do not have permission to do this");
  const [payment] = await db.select().from(paymentsTable).where(eq(paymentsTable.id, id));
  if (!payment) throw new HttpError(404, "Payment not found");
  const learner = await visibleLearner(user, payment.learnerId);
  const [fee] = await db.select().from(feesTable).where(eq(feesTable.id, payment.feeId));

  res.json({
    paymentId: payment.id,
    referenceNumber: payment.referenceNumber,
    learnerName: learner.fullName,
    admissionNumber: learner.admissionNumber,
    description: fee?.description ?? "School Fees",
    amount: Number(payment.amount),
    paymentMethod: payment.paymentMethod,
    status: payment.status,
    processedAt: (payment.processedAt ?? payment.createdAt).toISOString(),
    schoolName: "SA School Management System",
  });
});

router.get("/payments", allow("admin", "accountant", "parent", "learner"), async (req, res): Promise<void> => {
  const { learnerId, feeId } = parse(ListPaymentsQueryParams, req.query);
  const names = new Map((await visibleLearners(currentUser(req))).map((l) => [l.id, l.fullName]));
  const payments = await db.select().from(paymentsTable).orderBy(paymentsTable.id);
  res.json(
    payments
      .filter(
        (p) =>
          names.has(p.learnerId) &&
          (learnerId == null || p.learnerId === learnerId) &&
          (feeId == null || p.feeId === feeId),
      )
      .map((p) => formatPayment(p, names.get(p.learnerId) ?? null)),
  );
});

/**
 * The office records money it has received, which counts straight away.
 * A parent only reports a payment: it stays pending until the office confirms the money arrived.
 */
router.post("/payments", allow("admin", "accountant", "parent"), async (req, res): Promise<void> => {
  const user = currentUser(req);
  const { feeId, learnerId, amount, paymentMethod } = parse(ProcessPaymentBody, req.body);
  if (!Number.isInteger(amount) || amount <= 0) throw new HttpError(400, "Payment amount must be greater than zero");
  const learner = await visibleLearner(user, learnerId);
  const isParent = user.role === "parent";
  if (isParent && paymentMethod.endsWith("_card")) {
    throw new HttpError(400, "Online card payments are not available. Please pay by EFT, deposit or cash.");
  }

  const payment = await db.transaction(async (tx) => {
    const [fee] = await tx.select().from(feesTable).where(eq(feesTable.id, feeId));
    if (!fee || fee.learnerId !== learnerId) throw new HttpError(404, "Fee record not found");

    const waiting = await tx
      .select()
      .from(paymentsTable)
      .where(and(eq(paymentsTable.feeId, feeId), eq(paymentsTable.status, "pending")));
    const pending = isParent ? waiting.reduce((sum, p) => sum + Number(p.amount), 0) : 0;
    if (amount > feeFigures(fee).outstandingBalance - pending) {
      throw new HttpError(
        400,
        pending
          ? "Payments already waiting for confirmation cover this amount"
          : "Payment amount cannot exceed outstanding balance",
      );
    }

    if (!isParent) await creditFee(tx, feeId, amount);
    const [row] = await tx
      .insert(paymentsTable)
      .values({
        feeId,
        learnerId,
        amount: amount.toString(),
        paymentMethod,
        referenceNumber: `PAY-${Date.now()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
        status: isParent ? "pending" : "completed",
        processedAt: isParent ? null : new Date(),
      })
      .returning();
    return row;
  });
  res.status(201).json(formatPayment(payment, learner.fullName));
});

router.patch("/payments/:id/status", allow("admin", "accountant"), async (req, res): Promise<void> => {
  const { id } = parse(UpdatePaymentStatusParams, req.params);
  const { status } = parse(UpdatePaymentStatusBody, req.body);

  const payment = await db.transaction(async (tx) => {
    // Matching on "pending" means a double click cannot credit the fee twice.
    const [row] = await tx
      .update(paymentsTable)
      .set({ status, processedAt: new Date() })
      .where(and(eq(paymentsTable.id, id), eq(paymentsTable.status, "pending")))
      .returning();
    if (!row) throw new HttpError(409, "This payment is not waiting for confirmation");
    if (status === "completed") await creditFee(tx, row.feeId, Number(row.amount));
    return row;
  });
  const [learner] = await db.select().from(learnersTable).where(eq(learnersTable.id, payment.learnerId));
  res.json(formatPayment(payment, learner?.fullName ?? null));
});

export default router;
