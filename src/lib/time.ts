// All delivery dates are in IST (UTC+5:30), whatever timezone the server runs in.
const IST_OFFSET_MS = 330 * 60 * 1000;

/** Today's date in IST as YYYY-MM-DD. */
export function todayIST(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isSunday(isoDate: string): boolean {
  return new Date(`${isoDate}T00:00:00Z`).getUTCDay() === 0;
}

/** Re-attempt window from the brief: today to 3 days ahead (IST), never a Sunday. */
export function allowedReattemptDates(now: Date = new Date()): string[] {
  const today = todayIST(now);
  return [0, 1, 2, 3].map((n) => addDays(today, n)).filter((d) => !isSunday(d));
}

const SLOT_ENDS = { morning: 12, afternoon: 16, evening: 20 };

/** True when today's slot is already over (IST). */
export function slotIsOver(date: string, slot: keyof typeof SLOT_ENDS, now: Date = new Date()): boolean {
  return date === todayIST(now) && new Date(now.getTime() + IST_OFFSET_MS).getUTCHours() >= SLOT_ENDS[slot];
}

/** The first day and time that still leaves the courier two hours. Keeps to the day or time given, if any. */
export function soonestSlot(now: Date, day?: string, slot?: keyof typeof SLOT_ENDS): { date: string; slot: keyof typeof SLOT_ENDS } | null {
  const later = new Date(now.getTime() + 2 * 3_600_000);
  for (const date of allowedReattemptDates(now)) {
    if (day && date !== day) continue;
    for (const s of ['morning', 'afternoon', 'evening'] as const) {
      if (slot && s !== slot) continue;
      if (date > todayIST(now) || (todayIST(later) === date && !slotIsOver(date, s, later))) return { date, slot: s };
    }
  }
  return null;
}

/** The next two days we can come, after today. */
export function nextDates(now: Date = new Date()): string[] {
  return allowedReattemptDates(now).filter((d) => d > todayIST(now)).slice(0, 2);
}

export type DateCheck =
  | { ok: true; date: string }
  | { ok: false; reason: 'sunday' | 'out_of_range'; date: string; alternatives: string[] };

export function checkReattemptDate(dayOffset: number, now: Date = new Date()): DateCheck {
  const date = addDays(todayIST(now), dayOffset);
  const allowed = allowedReattemptDates(now);
  if (allowed.includes(date)) return { ok: true, date };
  return {
    ok: false,
    reason: isSunday(date) ? 'sunday' : 'out_of_range',
    date,
    // Asked for a day too far ahead: offer the latest ones we can do.
    alternatives: allowed.filter((d) => d > todayIST(now)).slice(isSunday(date) ? 0 : -2).slice(0, 2),
  };
}
