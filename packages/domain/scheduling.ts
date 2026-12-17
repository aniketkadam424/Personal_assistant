import { Temporal } from "@js-temporal/polyfill";
import type { Kind, Slot, Snapshot } from "../contracts/planning.js";
type Work = {
  id: string;
  title: string;
  goalId: string;
  priority: string;
  minutes: number;
  deadline: string | null;
  fixedDate: string | null;
  fixedTime: string | null;
  status: string;
  dependencies: string[];
  finishBefore?: number;
};
type Rhythm = {
  availableFrom: string;
  availableTo: string;
  sleepFrom: string;
  sleepTo: string;
  breakMinutes: number;
  weekStart: number;
  timezone: string;
};
type Range = { start: number; end: number };
export function bounds(kind: Kind, date: string, weekStart: number) {
  let first = Temporal.PlainDate.from(date);
  if (kind === "Monthly") first = first.with({ day: 1 });
  if (kind === "Weekly")
    first = first.subtract({
      days: ((first.dayOfWeek % 7) - weekStart + 7) % 7,
    });
  const days = kind === "Daily" ? 1 : kind === "Weekly" ? 7 : first.daysInMonth;
  return {
    first: first.toString(),
    last: first.add({ days: days - 1 }).toString(),
    days,
  };
}
function instant(date: string, clock: string, zone: string) {
  return (
    Temporal.PlainDateTime.from(date + "T" + clock).toZonedDateTime(zone)
      .epochMilliseconds / 60000
  );
}
function intervals(
  date: string,
  from: string,
  to: string,
  zone: string,
): Range[] {
  const next = Temporal.PlainDate.from(date).add({ days: 1 }).toString();
  const start = instant(date, from, zone),
    end = instant(date, to, zone);
  return from < to
    ? [{ start, end }]
    : [
        { start: instant(date, "00:00", zone), end },
        { start, end: instant(next, "00:00", zone) },
      ];
}
const iso = (minute: number) => new Date(minute * 60000).toISOString();
export function schedule(
  kind: Kind,
  date: string,
  selection: string[],
  tasks: Work[],
  p: Rhythm,
  allowed: Map<string, Set<string>> | null = null,
  now = Date.now(),
  commitments: { start: number; end: number; title: string }[] = [],
): Snapshot {
  const period = bounds(kind, date, p.weekStart);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const requested = new Set(selection),
    issues: string[] = [],
    slots: Slot[] = [];
  const windows: { date: string; range: Range }[] = [],
    occupied: Range[] = [...commitments];
  const startOfNow = Math.max(
    Math.ceil(now / 60000),
    instant(date, "00:00", p.timezone),
  );
  for (let i = 0; i < period.days; i++) {
    const date = Temporal.PlainDate.from(period.first)
      .add({ days: i })
      .toString();
    for (const range of intervals(
      date,
      p.availableFrom,
      p.availableTo,
      p.timezone,
    ))
      windows.push({ date, range });
    occupied.push(...intervals(date, p.sleepFrom, p.sleepTo, p.timezone));
  }
  // Include rest immediately beyond the period for fixed work crossing midnight.
  occupied.push(
    ...intervals(
      Temporal.PlainDate.from(period.last).add({ days: 1 }).toString(),
      p.sleepFrom,
      p.sleepTo,
      p.timezone,
    ),
  );
  const readyAfter = new Map<string, number>();
  const rank = (name: string) => ["High", "Normal", "Low"].indexOf(name);
  function eligible(t: Work, date: string) {
    return (
      (!t.deadline || date <= t.deadline) &&
      (!allowed || allowed.get(t.id)?.has(date))
    );
  }
  function add(t: Work, date: string, start: number, end: number) {
    slots.push({
      id: t.id,
      title: t.title,
      goalId: t.goalId,
      date,
      start: iso(start),
      end: iso(end),
      minutes: t.minutes,
      fixed: !!t.fixedDate,
    });
    readyAfter.set(t.id, end);
  }
  const fixed = tasks
    .filter((t) => t.fixedDate && t.status !== "Cancelled")
    .map((task) => {
      const date = task.fixedDate!;
      const start = instant(date, task.fixedTime!, p.timezone);
      return { task, date, start, end: start + task.minutes };
    });
  const rest = occupied.slice();
  for (const { task: t, date, start, end } of fixed) {
    const lastDate = Temporal.Instant.fromEpochMilliseconds(end * 60000 - 1)
      .toZonedDateTimeISO(p.timezone)
      .toPlainDate()
      .toString();
    const conflict =
      end > (t.finishBefore ?? Infinity) ||
      (!!t.deadline && lastDate > t.deadline) ||
      rest.some((r) => start < r.end && r.start < end) ||
      fixed.some(
        (other) =>
          other.task.id !== t.id &&
          start < other.end + p.breakMinutes &&
          other.start < end + p.breakMinutes,
      );
    occupied.push({ start: start - p.breakMinutes, end: end + p.breakMinutes });
    if (!requested.has(t.id)) continue;
    const wallTime = Temporal.Instant.fromEpochMilliseconds(start * 60000)
      .toZonedDateTimeISO(p.timezone)
      .toPlainTime()
      .toString({ smallestUnit: "minute" });
    if (
      wallTime !== t.fixedTime ||
      t.status === "Completed" ||
      date < period.first ||
      date > period.last ||
      start < startOfNow ||
      conflict ||
      !eligible(t, date) ||
      ["Blocked", "Missed"].includes(t.status)
    ) {
      issues.push(
        t.title +
          " — fixed time unavailable, outside this plan, or task needs review.",
      );
      continue;
    }
    add(t, date, start, end);
  }
  const pending = tasks
    .filter((t) => requested.has(t.id) && !t.fixedDate)
    .sort(
      (a, b) =>
        (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999") ||
        rank(a.priority) - rank(b.priority) ||
        a.id.localeCompare(b.id),
    );
  const done = new Set(
    tasks.filter((t) => t.status === "Completed").map((t) => t.id),
  );
  while (pending.length) {
    const index = pending.findIndex((t) =>
      t.dependencies.every((id) => done.has(id) || readyAfter.has(id)),
    );
    if (index < 0) {
      issues.push(
        ...pending.map(
          (t) => t.title + " — prerequisite unfinished or outside this plan.",
        ),
      );
      break;
    }
    const t = pending.splice(index, 1)[0];
    if (["Completed", "Cancelled", "Blocked", "Missed"].includes(t.status)) {
      issues.push(t.title + " — resolve task status before scheduling.");
      continue;
    }
    const earliest = Math.max(
      startOfNow,
      ...t.dependencies.map((id) => readyAfter.get(id) ?? 0),
    );
    let placed = false;
    occupied.sort((a, b) => a.start - b.start);
    for (const w of windows) {
      if (!eligible(t, w.date)) continue;
      let start = Math.max(w.range.start, earliest);
      for (const r of occupied) {
        if (start + t.minutes <= r.start) break;
        if (start < r.end) start = r.end;
      }
      const end = start + t.minutes;
      if (end > w.range.end || end > (t.finishBefore ?? Infinity)) continue;
      add(t, w.date, start, end);
      occupied.push({
        start: start - p.breakMinutes,
        end: end + p.breakMinutes,
      });
      placed = true;
      break;
    }
    if (!placed)
      issues.push(
        t.title +
          " — no " +
          t.minutes +
          " minute opening before its deadline within the approved scope.",
      );
  }
  for (const s of slots.filter((s) => s.fixed)) {
    if (
      byId
        .get(s.id)!
        .dependencies.some(
          (id) =>
            !done.has(id) &&
            (!readyAfter.has(id) ||
              readyAfter.get(id)! > Date.parse(s.start) / 60000),
        )
    )
      issues.push(
        s.title + " — prerequisite cannot finish before the fixed start.",
      );
  }
  slots.sort((a, b) => a.start.localeCompare(b.start));
  return { slots, issues, timezone: p.timezone };
}
