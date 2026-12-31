// The server runs in UTC. School days follow South African time.
const TIME_ZONE = process.env.SCHOOL_TIMEZONE || "Africa/Johannesburg";

/** Today as YYYY-MM-DD */
export function schoolToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Today as Monday, Tuesday, ... */
export function schoolWeekday(): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, weekday: "long" }).format(new Date());
}

export function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}
