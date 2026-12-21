/**
 * Calendar days in the run's time zone -- workflow_interpreter.py's
 * resolve_run_timezone, run_today, resolve_time_token, parse_date_loose and
 * dedupe_period, on Intl.DateTimeFormat instead of zoneinfo.
 *
 * It matters because "today" is a calendar day, and a calendar day depends on
 * where you are standing. A 7am Melbourne schedule fires at 21:00 UTC the
 * evening BEFORE, so a plan asking for "today's meetings" in UTC got
 * yesterday's, every morning, for everybody east of Greenwich.
 *
 * Python's aware-datetime arithmetic is wall-clock arithmetic, and turning a
 * wall time back into an instant follows PEP 495 with fold=0: an ambiguous
 * time (the repeated hour when clocks go back) is its FIRST occurrence, and a
 * time that doesn't exist (the hour skipped when clocks go forward) is read
 * with the offset from before the change. `instantOf` does the same.
 */
import { PyError, pyStrip } from "./py";

export interface RunZone {
  /** The IANA name, or "UTC". */
  tz: string;
  /** What the run reports as its zone (RUN_TZ_NAME). */
  name: string;
}

export const UTC_ZONE: RunZone = { tz: "UTC", name: "UTC" };

export const TIMEZONE_NAME_RE = /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/;

// Said once per isolate, not once per run: a missing zone would otherwise
// print on every run of every plan.
let zoneLoadWarned = false;

/**
 * (zone, name) for a run's `timezone` argument. A valid IANA name is used;
 * anything else -- None, "", a typo, something shaped like a path -- is UTC.
 * Never raises: a run is never refused over which clock it reads.
 *
 * zoneinfo on Linux reads zone files by exact name, so "australia/melbourne"
 * is not a zone there; Intl would accept it, so a name Intl only knows in
 * another case is refused here too.
 */
export function resolveRunTimezone(name: unknown, log: (line: string) => void): RunZone {
  if (typeof name !== "string" || name.length > 64) return UTC_ZONE;
  const clean = pyStrip(name);
  if (!TIMEZONE_NAME_RE.test(clean)) return UTC_ZONE;
  try {
    const resolved = new Intl.DateTimeFormat("en-US", { timeZone: clean }).resolvedOptions().timeZone;
    if (resolved !== clean && resolved.toLowerCase() === clean.toLowerCase()) throw new RangeError(`Invalid time zone specified: ${clean}`);
    return { tz: clean, name: clean };
  } catch (err) {
    if (!zoneLoadWarned) {
      zoneLoadWarned = true;
      const kind = err instanceof Error ? err.name : "Error";
      log(`[timezone] couldn't load the time zone '${clean}' (${kind}), so this run counts days in UTC.`);
    }
    return UTC_ZONE;
  }
}

export interface Wall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(tz, f);
  }
  return f;
}

function utcWall(ms: number): Wall {
  const d = new Date(ms);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    ms: d.getUTCMilliseconds(),
  };
}

/** The wall clock in `tz` at instant `ms`. */
export function wallAt(ms: number, tz: string): Wall {
  if (tz === "UTC") return utcWall(ms);
  const parts: Record<string, number> = {};
  for (const part of formatterFor(tz).formatToParts(new Date(ms))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour === 24 ? 0 : parts.hour,
    minute: parts.minute,
    second: parts.second,
    ms: ((ms % 1000) + 1000) % 1000,
  };
}

function wallAsUtc(w: Wall): number {
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second, w.ms);
}

function offsetAt(ms: number, tz: string): number {
  return wallAsUtc(wallAt(ms, tz)) - ms;
}

function sameWall(a: Wall, b: Wall): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute && a.second === b.second;
}

/** The instant a wall time in `tz` names, PEP 495 fold=0 (see the top of this file). */
export function instantOf(w: Wall, tz: string): number {
  const t = wallAsUtc(w);
  if (tz === "UTC") return t;
  const before = offsetAt(t - 86_400_000, tz);
  const offsets = new Set([before, offsetAt(t + 86_400_000, tz), offsetAt(t, tz), offsetAt(t - before, tz)]);
  const valid = [...offsets].map((o) => t - o).filter((i) => sameWall(wallAt(i, tz), w));
  if (valid.length) return Math.min(...valid);
  return t - before;
}

/** `local + timedelta(days=n)` on an aware datetime: the wall clock moves, the zone stays. */
export function addDays(w: Wall, days: number): Wall {
  const moved = utcWall(Date.UTC(w.year, w.month - 1, w.day + days, w.hour, w.minute, w.second, w.ms));
  if (!(moved.year >= 1 && moved.year <= 9999) || Number.isNaN(moved.year)) throw new PyError("OverflowError", "date value out of range");
  return moved;
}

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

/** strftime("%Y-%m-%d"). */
export function formatDate(w: Pick<Wall, "year" | "month" | "day">): string {
  return `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}`;
}

/** strftime("%Y-%m-%dT%H:%M:%S.000") -- the zone's own clock, no zone marker (MYOB's OData datetime literal). */
export function formatNaive(w: Wall): string {
  return `${formatDate(w)}T${pad(w.hour)}:${pad(w.minute)}:${pad(w.second)}.000`;
}

/** strftime("%Y-%m-%dT%H:%M:%SZ") of an instant, in UTC. */
export function formatUtcZ(ms: number): string {
  const w = utcWall(ms);
  return `${formatDate(w)}T${pad(w.hour)}:${pad(w.minute)}:${pad(w.second)}Z`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** strftime("%-d %b %Y") of a UTC-midnight day: "31 Mar 2026" (a bare 31/03 means different things either side of the Pacific). */
export function formatDayMonthYear(dayMs: number): string {
  const w = utcWall(dayMs);
  return `${w.day} ${MONTHS[w.month - 1]} ${w.year}`;
}

/**
 * The one controlled extension to "templates are plain dotted paths, never
 * expressions": "now"/"today_start"/"today_end" optionally followed by a
 * signed day count, e.g. "today_start-1" (yesterday) or "today_end+2". An
 * optional "_date"/"_naive" sits between the base token and the offset.
 * Still a fixed, whitelisted shape (one base token + one integer), not
 * arbitrary code -- resolved fresh against the real current time wherever it
 * is used, never a value baked in at schedule-save time.
 */
export const TIME_TOKEN_RE = /^(now|today_start|today_end)(_date|_naive)?([+-]\d+)?$/;

/**
 * now/today_start/today_end, optionally in another shape and optionally
 * shifted by whole days. The default is a full UTC instant ending in "Z";
 * "_date" is "2026-09-08"; "_naive" is "2026-09-08T00:00:00.000" -- MYOB's
 * OData filters require a datetime'...' literal in exactly that shape and
 * refuse one carrying a "Z".
 *
 * Days are counted in the run's zone: today_start is the instant that zone's
 * day began, so for a Melbourne run on 28 September it is
 * "2026-09-27T14:00:00Z". "_date" and "_naive" are the zone's own calendar
 * and clock, because that is what a person (and MYOB) means by them.
 */
export function resolveTimeToken(token: string, nowMs: number, zone: RunZone): string | null {
  const match = TIME_TOKEN_RE.exec(token);
  if (!match) return null;
  const [, base, fmt, offset] = match;
  // Whole days are added to the zone's wall clock, so "today_start+1" is
  // tomorrow's midnight there even across a daylight-saving change.
  let local = addDays(wallAt(nowMs, zone.tz), offset ? Number(offset) : 0);
  if (base === "today_start") local = { ...local, hour: 0, minute: 0, second: 0, ms: 0 };
  else if (base === "today_end") local = { ...local, hour: 23, minute: 59, second: 59, ms: 0 };
  if (fmt === "_date") return formatDate(local);
  if (fmt === "_naive") return formatNaive(local);
  return formatUtcZ(instantOf(local, zone.tz));
}

/**
 * Today's calendar day in the run's zone, as that day's UTC midnight -- the
 * same shape parseDateLoose gives a record's date, so "days since" is a
 * subtraction of two calendar days and never off by the hours between here
 * and Greenwich.
 */
export function runToday(nowMs: number, zone: RunZone): number {
  const w = wallAt(nowMs, zone.tz);
  return Date.UTC(w.year, w.month - 1, w.day);
}

function isoWeek(dayMs: number): { year: number; week: number } {
  const d = new Date(dayMs);
  const weekday = (d.getUTCDay() + 6) % 7; // Monday = 0
  const thursday = new Date(dayMs + (3 - weekday) * 86_400_000);
  const year = thursday.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(year, 0, 4));
  const firstWeekday = (firstThursday.getUTCDay() + 6) % 7;
  const week1Monday = firstThursday.getTime() - firstWeekday * 86_400_000;
  return { year, week: Math.floor((thursday.getTime() - week1Monday) / (7 * 86_400_000)) + 1 };
}

/**
 * The period a windowed duplicate key belongs to, counted in the run's zone:
 * "day" -> "2026-09-28", "week" -> "2026-W40" (ISO week), anything else ->
 * null, which leaves the key exactly as it always was.
 */
export function dedupePeriod(window: unknown, nowMs: number, zone: RunZone): string | null {
  if (window === "day") return formatDate(utcWall(runToday(nowMs, zone)));
  if (window === "week") {
    const { year, week } = isoWeek(runToday(nowMs, zone));
    return `${year}-W${pad(week)}`;
  }
  return null;
}

/** A timestamp that names its own zone: "...T15:00:00Z", "...T09:30:00.123+10:00". */
const INSTANT_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})$/i;
/** What strptime("%Y-%m-%d") accepts in ten characters. */
const STRPTIME_DATE_RE = /^(\d{4})-(1[0-2]|0[1-9]|[1-9])-(3[01]|[12]\d|0[1-9]|[1-9]| [1-9])$/;

function validDay(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Dates come back in whatever shape a provider felt like. Only the calendar
 * day matters for "how many days ago", returned as that day's UTC midnight.
 *
 * A bare date, or a datetime with no zone (MYOB's), is already a calendar
 * day as the person means it: its first ten characters. A timestamp that
 * names its zone is an INSTANT, and its day is the day it fell on in the
 * run's zone: "2026-09-27T15:00:00Z" is 28 September in Melbourne. The one
 * exception is exactly midnight UTC, which is how HubSpot and others write a
 * plain date ("2026-09-27T00:00:00.000Z" means the 27th everywhere).
 */
export function parseDateLoose(value: unknown, zone: RunZone): number | null {
  if (typeof value !== "string" || value.length < 10) return null;
  const text = pyStrip(value);
  const instant = INSTANT_RE.exec(text);
  if (instant) {
    const [, y, mo, d, hh, mm, ssRaw, frac, zoneRaw] = instant;
    const ss = ssRaw ?? "00";
    const zoneText = zoneRaw.toUpperCase();
    const plainDate = hh === "00" && mm === "00" && ss === "00" && ["Z", "+00:00", "+0000", "-00:00"].includes(zoneText);
    if (!plainDate) {
      // datetime.fromisoformat's own limits: a real day, a real clock, an
      // offset strictly inside a day. Anything else falls through to the date.
      const hour = Number(hh);
      const minute = Number(mm);
      const second = Number(ss);
      let offsetMin = 0;
      if (zoneText !== "Z") {
        const sign = zoneText[0] === "-" ? -1 : 1;
        const digits = zoneText.slice(1).replace(":", "");
        offsetMin = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2)));
      }
      if (validDay(Number(y), Number(mo), Number(d)) && hour < 24 && minute < 60 && second < 60 && Math.abs(offsetMin) < 24 * 60) {
        const micros = frac ? Number(frac.slice(0, 6).padEnd(6, "0")) : 0;
        const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), hour, minute, second) + Math.floor(micros / 1000) - offsetMin * 60_000;
        return runToday(ms, zone);
      }
    }
  }
  const date = STRPTIME_DATE_RE.exec(text.slice(0, 10));
  if (!date) return null;
  const [year, month, day] = [Number(date[1]), Number(date[2]), Number(date[3].trim())];
  return validDay(year, month, day) ? Date.UTC(year, month - 1, day) : null;
}
