/**
 * When a schedule fires next: a five-field cron read on the wall clock of an IANA time zone,
 * worked out with Intl alone (zero dependencies).
 * Ported from autonome_os/packages/automation-worker/src/lib/schedule-time.ts.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const HORIZON_DAYS = 366 * 8 + 1;

export interface CronSpec {
  minutes: number[];
  hours: number[];
  daysOfMonth: Set<number>;
  months: Set<number>;
  /** 0 = Sunday .. 6 = Saturday. */
  daysOfWeek: Set<number>;
  anyDayOfMonth: boolean;
  anyDayOfWeek: boolean;
  /** True when minute or hour uses `*` or a step (a rhythm on real time rather than a fixed time of day). */
  interval: boolean;
}

const MONTH_NAMES: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};
const DAY_NAMES: Record<string, number> = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };

function token(text: string, names: Record<string, number> | null): number | null {
  if (/^\d{1,2}$/.test(text)) return Number(text);
  const upper = text.toUpperCase();
  return names && upper in names ? (names[upper] as number) : null;
}

function parseField(
  field: string,
  min: number,
  max: number,
  names: Record<string, number> | null,
  allowQuestion: boolean,
): number[] | null {
  if (!field) return null;
  const values = new Set<number>();
  for (const part of field.split(",")) {
    if (!part) return null;
    const [rangeText, stepText, ...extra] = part.split("/");
    if (extra.length > 0 || !rangeText) return null;
    let step = 1;
    if (stepText !== undefined) {
      if (!/^\d{1,2}$/.test(stepText)) return null;
      step = Number(stepText);
      if (step < 1) return null;
    }
    let from: number;
    let to: number;
    if (rangeText === "*" || (allowQuestion && rangeText === "?")) {
      from = min;
      to = max;
    } else {
      const bounds = rangeText.split("-");
      if (bounds.length > 2) return null;
      const a = token(bounds[0]!, names);
      if (a === null) return null;
      from = a;
      if (bounds.length === 2) {
        const b = token(bounds[1]!, names);
        if (b === null) return null;
        to = b;
      } else {
        to = stepText !== undefined ? max : a;
      }
    }
    if (from < min || to > max || from > to) return null;
    for (let v = from; v <= to; v += step) values.add(v);
  }
  return [...values].sort((a, b) => a - b);
}

/** Normalizes a 6- or 7-field cron with a leading 0 seconds field into 5 fields. */
export function toFiveFieldCron(cron: string): string {
  const fields = cron.trim().split(/\s+/);
  if (fields.length === 6 && fields[0] === "0") return fields.slice(1).join(" ");
  if (fields.length === 7 && fields[0] === "0") return fields.slice(1, 6).join(" ");
  return fields.join(" ");
}

/** Parses a 5-field cron this scheduler can run, or null. */
export function parseCron(cron: string): CronSpec | null {
  if (typeof cron !== "string" || cron.length > 200) return null;
  const raw = cron.trim().split(/\s+/);
  if (raw.length === 7 || (raw.length === 6 && raw[0] !== "0")) return null;
  const fields = toFiveFieldCron(cron).split(" ");
  if (fields.length !== 5) return null;
  const [minuteF, hourF, domF, monthF, dowF] = fields as [string, string, string, string, string];
  const minutes = parseField(minuteF, 0, 59, null, false);
  const hours = parseField(hourF, 0, 23, null, false);
  const doms = parseField(domF, 1, 31, null, true);
  const months = parseField(monthF, 1, 12, MONTH_NAMES, false);
  const dowsRaw = parseField(dowF, 0, 7, DAY_NAMES, true);
  if (!minutes || !hours || !doms || !months || !dowsRaw) return null;
  return {
    minutes,
    hours,
    daysOfMonth: new Set(doms),
    months: new Set(months),
    daysOfWeek: new Set(dowsRaw.map((d) => (d === 7 ? 0 : d))),
    anyDayOfMonth: domF.startsWith("*") || domF === "?",
    anyDayOfWeek: dowF.startsWith("*") || dowF === "?",
    interval: /[*/]/.test(minuteF) || /[*/]/.test(hourF),
  };
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(zone, f);
  }
  return f;
}

export function zoneIsKnown(zone: string): boolean {
  try {
    formatterFor(zone).format(0);
    return true;
  } catch {
    return false;
  }
}

export interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function wallClockAt(ms: number, zone: string): WallClock {
  const parts = formatterFor(zone).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const hour = get("hour");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: hour === 24 ? 0 : hour,
    minute: get("minute"),
    second: get("second"),
  };
}

function wallAsUtc(w: WallClock): number {
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
}

export function zoneOffsetMs(ms: number, zone: string): number {
  const whole = Math.floor(ms / 1000) * 1000;
  return wallAsUtc(wallClockAt(whole, zone)) - whole;
}

export function realInstantsOfWall(year: number, month: number, day: number, hour: number, minute: number, zone: string): number[] {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const before = zoneOffsetMs(wall - DAY_MS, zone);
  const after = zoneOffsetMs(wall + DAY_MS, zone);
  return [...new Set([before, after])]
    .map((offset) => wall - offset)
    .filter((t) => wallAsUtc(wallClockAt(t, zone)) === wall)
    .sort((a, b) => a - b);
}

export function zonedWallToUtc(year: number, month: number, day: number, hour: number, minute: number, zone: string): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const real = realInstantsOfWall(year, month, day, hour, minute, zone);
  if (real.length > 0) return real[0]!;
  return wall - zoneOffsetMs(wall - DAY_MS, zone);
}

function dayMatches(spec: CronSpec, dayOfMonth: number, dayOfWeek: number): boolean {
  const domOk = spec.daysOfMonth.has(dayOfMonth);
  const dowOk = spec.daysOfWeek.has(dayOfWeek);
  if (spec.anyDayOfMonth && spec.anyDayOfWeek) return true;
  if (spec.anyDayOfMonth) return dowOk;
  if (spec.anyDayOfWeek) return domOk;
  return domOk || dowOk;
}

function nextFireOnDay(spec: CronSpec, zone: string, year: number, month1: number, day: number, afterMs: number): number | null {
  const date = new Date(Date.UTC(year, month1 - 1, day));
  const month = date.getUTCMonth() + 1;
  if (!spec.months.has(month) || !dayMatches(spec, date.getUTCDate(), date.getUTCDay())) return null;
  let best: number | null = null;
  for (const hour of spec.hours) {
    if (hour > 3) break;
    for (const minute of spec.minutes) {
      const instants = spec.interval
        ? realInstantsOfWall(date.getUTCFullYear(), month, date.getUTCDate(), hour, minute, zone)
        : [zonedWallToUtc(date.getUTCFullYear(), month, date.getUTCDate(), hour, minute, zone)];
      for (const t of instants) if (t > afterMs && (best === null || t < best)) best = t;
    }
  }
  return best;
}

export function nextFireAfter(spec: CronSpec, zone: string, afterMs: number): number | null {
  const start = wallClockAt(afterMs, zone);
  const startMinutes = start.hour * 60 + start.minute;
  for (let i = 0; i < HORIZON_DAYS; i++) {
    const date = new Date(Date.UTC(start.year, start.month - 1, start.day + i));
    const month = date.getUTCMonth() + 1;
    if (!spec.months.has(month)) continue;
    const dayOfMonth = date.getUTCDate();
    if (!dayMatches(spec, dayOfMonth, date.getUTCDay())) continue;
    let best: number | null = null;
    for (const hour of spec.hours) {
      for (const minute of spec.minutes) {
        if (i === 0 && hour * 60 + minute < startMinutes - 180) continue;
        const instants = spec.interval
          ? realInstantsOfWall(date.getUTCFullYear(), month, dayOfMonth, hour, minute, zone)
          : [zonedWallToUtc(date.getUTCFullYear(), month, dayOfMonth, hour, minute, zone)];
        for (const t of instants) {
          if (t > afterMs && (best === null || t < best)) best = t;
        }
      }
    }
    if (best !== null) {
      if (i + 1 < HORIZON_DAYS) {
        const tomorrow = nextFireOnDay(spec, zone, start.year, start.month, start.day + i + 1, afterMs);
        if (tomorrow !== null && tomorrow < best) return tomorrow;
      }
      return best;
    }
  }
  return null;
}

/** Shortest gap between two fires of a cron in minutes (UTC clock, next 200 fires). */
export function shortestGapMinutes(spec: CronSpec, fromMs: number = Date.UTC(2026, 0, 5)): number | null {
  let previous = nextFireAfter(spec, "UTC", fromMs);
  if (previous === null) return null;
  let shortest: number | null = null;
  for (let i = 0; i < 200; i++) {
    const next = nextFireAfter(spec, "UTC", previous);
    if (next === null) break;
    const gap = (next - previous) / MINUTE_MS;
    if (shortest === null || gap < shortest) shortest = gap;
    previous = next;
  }
  return shortest;
}

export function nextRunAfter(cron: string, zone: string, afterMs: number): number | null {
  const spec = parseCron(cron);
  if (!spec || !zoneIsKnown(zone)) return null;
  return nextFireAfter(spec, zone, afterMs);
}

export function minuteIso(ms: number): string {
  return new Date(Math.floor(ms / MINUTE_MS) * MINUTE_MS).toISOString();
}
