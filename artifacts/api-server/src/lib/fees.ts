import type { Fee } from "@workspace/db";
import { schoolToday } from "./dates";

/** All money is stored and sent in cents. */
export function feeFigures(fee: Fee) {
  const totalAmount = Number(fee.totalAmount);
  const amountPaid = Number(fee.amountPaid);
  const outstandingBalance = Math.max(0, totalAmount - amountPaid);
  // Worked out on the fly, so a fee becomes overdue by itself when its due date passes.
  const status =
    outstandingBalance === 0 ? "paid" : fee.dueDate < schoolToday() ? "overdue" : amountPaid > 0 ? "partial" : "outstanding";
  return { totalAmount, amountPaid, outstandingBalance, status };
}

export function feeTotals(fees: Fee[]) {
  const figures = fees.map(feeFigures);
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const totalFees = sum(figures.map((f) => f.totalAmount));
  const totalCollected = sum(figures.map((f) => f.amountPaid));
  const overdue = figures.filter((f) => f.status === "overdue");
  return {
    totalFees,
    totalCollected,
    totalOutstanding: sum(figures.map((f) => f.outstandingBalance)),
    totalOverdue: sum(overdue.map((f) => f.outstandingBalance)),
    overdueCount: overdue.length,
    collectionRate: totalFees > 0 ? Math.round((totalCollected / totalFees) * 1000) / 10 : 0,
  };
}
