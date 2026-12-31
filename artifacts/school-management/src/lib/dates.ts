/** Today in the user's own time zone as YYYY-MM-DD (toISOString would give yesterday just after midnight). */
export function localToday(): string {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}
