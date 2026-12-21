import type {
  Check,
  CheckOutcome,
  CheckRecurrence,
  CheckResult,
  CheckSchedule,
  Note,
} from './notes.js';

export const TYPE_CHECK = 'type-check';

const dayMs = 86_400_000;
const recurrences: CheckRecurrence[] = ['daily', 'weekly', 'monthly', 'yearly'];

export function isCheckOutcome(value: unknown): value is CheckOutcome {
  return value === 'success' || value === 'failure';
}

function isoInstant(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

function zoneFormat(timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  });
}

export function validCheck(note: Note): boolean {
  if (note.typeId !== TYPE_CHECK) return note.check === undefined;
  const check = note.check;
  if (
    !check ||
    note.startedAt !== undefined ||
    !isoInstant(note.timestamp) ||
    !isoInstant(check.anchorAt) ||
    !recurrences.includes(check.recurrence) ||
    typeof check.timeZone !== 'string' ||
    !check.timeZone ||
    (check.notificationsEnabled !== undefined && typeof check.notificationsEnabled !== 'boolean') ||
    !Array.isArray(check.results)
  )
    return false;
  try {
    zoneFormat(check.timeZone);
  } catch {
    return false;
  }
  const dates = new Set([note.timestamp]);
  for (const result of check.results) {
    if (
      !result ||
      !isoInstant(result.scheduledAt) ||
      !isoInstant(result.markedAt) ||
      !isCheckOutcome(result.outcome) ||
      dates.has(result.scheduledAt)
    )
      return false;
    dates.add(result.scheduledAt);
  }
  return true;
}

function wallTime(instant: number, zone: Intl.DateTimeFormat): Date {
  const parts = new Map(
    zone.formatToParts(instant).map(({ type, value }) => [type, Number(value)]),
  );
  const wall = new Date(instant);
  wall.setUTCFullYear(parts.get('year')!, parts.get('month')! - 1, parts.get('day'));
  wall.setUTCHours(parts.get('hour')!, parts.get('minute'), parts.get('second'));
  return wall;
}

function toInstant(wall: Date, zone: Intl.DateTimeFormat): number {
  const time = wall.getTime();
  // Consider the offsets on both sides of local midnight transitions. Prefer the
  // earlier instant for repeated times and shift forward through skipped times.
  const candidates = [time - dayMs, time + dayMs]
    .map((sample) => time - (wallTime(sample, zone).getTime() - sample))
    .sort((a, b) => a - b);
  return (
    candidates.find((candidate) => wallTime(candidate, zone).getTime() >= time) ?? candidates[1]
  );
}

/** First occurrence strictly after the given instant, keeping the original wall time and day. */
export function nextCheckAt(schedule: CheckSchedule, after: number): string {
  const zone = zoneFormat(schedule.timeZone);
  const anchor = wallTime(Date.parse(schedule.anchorAt), zone);
  const boundary = wallTime(after, zone);
  const months =
    (boundary.getUTCFullYear() - anchor.getUTCFullYear()) * 12 +
    boundary.getUTCMonth() -
    anchor.getUTCMonth();
  const monthStep = schedule.recurrence === 'yearly' ? 12 : 1;
  const dayStep = schedule.recurrence === 'weekly' ? 7 : 1;
  const byMonth = schedule.recurrence === 'monthly' || schedule.recurrence === 'yearly';
  const estimate = byMonth
    ? Math.floor(months / monthStep)
    : Math.floor((boundary.getTime() - anchor.getTime()) / (dayStep * dayMs));
  for (let step = Math.max(estimate, 1); ; step++) {
    const candidate = new Date(anchor);
    if (byMonth) {
      const month = anchor.getUTCMonth() + step * monthStep;
      candidate.setUTCFullYear(anchor.getUTCFullYear(), month + 1, 0);
      const last = candidate.getUTCDate();
      candidate.setUTCFullYear(anchor.getUTCFullYear(), month, Math.min(anchor.getUTCDate(), last));
    } else {
      candidate.setUTCDate(anchor.getUTCDate() + step * dayStep);
    }
    const instant = toInstant(candidate, zone);
    if (instant > after) return new Date(instant).toISOString();
  }
}

export type CheckedNote = Note & { check: Check };

export function isCheckedNote(note: Note | undefined | null): note is CheckedNote {
  return note?.typeId === TYPE_CHECK && note.check !== undefined;
}

export type CheckChoices = Readonly<Record<string, CheckOutcome>>;

function sameCheckSchedule(a: CheckSchedule, b: CheckSchedule) {
  return a.recurrence === b.recurrence && a.timeZone === b.timeZone && a.anchorAt === b.anchorAt;
}

export function checkDifferences(local: CheckedNote, server: CheckedNote) {
  const localResults = new Map(local.check.results.map((result) => [result.scheduledAt, result]));
  const results = server.check.results.flatMap((remote) => {
    const own = localResults.get(remote.scheduledAt);
    return own && own.outcome !== remote.outcome ? [{ local: own, server: remote }] : [];
  });
  return {
    results,
    settings:
      !sameCheckSchedule(local.check, server.check) ||
      (local.check.notificationsEnabled ?? true) !== (server.check.notificationsEnabled ?? true) ||
      local.title !== server.title ||
      local.text !== server.text ||
      local.textFormat !== server.textFormat ||
      local.authorId !== server.authorId,
  };
}

/** The preferred card supplies settings. Equivalent results keep the server's mark time. */
export function mergeCheckResults(
  preferred: CheckedNote,
  local: CheckedNote,
  server: CheckedNote,
  choices: CheckChoices,
): CheckedNote {
  const results = new Map<string, CheckResult>(
    server.check.results.map((result) => [result.scheduledAt, result]),
  );
  for (const result of local.check.results) {
    const existing = results.get(result.scheduledAt);
    if (
      !existing ||
      (existing.outcome !== result.outcome && choices[result.scheduledAt] === result.outcome)
    )
      results.set(result.scheduledAt, result);
  }
  let timestamp = sameCheckSchedule(local.check, server.check)
    ? [local.timestamp, server.timestamp].sort()[1]
    : preferred.timestamp;
  while (results.has(timestamp)) timestamp = nextCheckAt(preferred.check, Date.parse(timestamp));
  return {
    ...preferred,
    timestamp,
    check: {
      ...preferred.check,
      results: [...results.values()].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)),
    },
  };
}
