import { Temporal } from "@js-temporal/polyfill";
import type { Prisma, CalendarEvent } from "@prisma/client";
import { bounds } from "../../packages/domain/scheduling.js";
import { dayStart, localDate } from "../../packages/domain/calendar.js";
import type { Conflict } from "../../packages/contracts/calendar.js";
import type { Kind, Snapshot } from "../../packages/contracts/planning.js";

export async function reservations(
  tx: Prisma.TransactionClient,
  userId: string,
  kind: Kind,
  date: string,
  p: { weekStart: number; timezone: string },
) {
  const b = bounds(kind, date, p.weekStart);
  const rows = await tx.calendarEvent.findMany({
    where: {
      userId,
      cancelledAt: null,
      reservedFrom: {
        lt: dayStart(
          Temporal.PlainDate.from(b.last).add({ days: 2 }).toString(),
          p.timezone,
        ),
      },
      reservedUntil: { gt: dayStart(b.first, p.timezone) },
    },
    orderBy: { startsAt: "asc" },
    select: { title: true, reservedFrom: true, reservedUntil: true },
  });
  return rows.map((e) => ({
    title: e.title,
    start: e.reservedFrom.getTime() / 60000,
    end: e.reservedUntil.getTime() / 60000,
  }));
}
const overlap = (a: number, b: number, c: number, d: number) => a < d && c < b;
const millis = (d: Date | string) => new Date(d).getTime();
export async function calendarFeed(
  tx: Prisma.TransactionClient,
  userId: string,
  from: Date,
  until: Date,
) {
  const events = await tx.calendarEvent.findMany({
    where: {
      userId,
      cancelledAt: null,
      reservedFrom: { lt: until },
      reservedUntil: { gt: from },
    },
    orderBy: { startsAt: "asc" },
  });
  const conflicts: Conflict[] = [];
  if (!events.length) return { events, conflicts };
  const [p, plans, tasks] = await Promise.all([
    tx.userPreferences.findUniqueOrThrow({ where: { userId } }),
    tx.planVersion.findMany({
      where: { userId, state: "Approved" },
      select: {
        id: true,
        period: true,
        startOn: true,
        kind: true,
        selection: true,
        snapshot: true,
      },
    }),
    tx.task.findMany({
      where: { userId, status: { notIn: ["Cancelled", "Completed"] } },
      select: {
        id: true,
        title: true,
        deadline: true,
        sourceEventId: true,
        minutes: true,
        fixedDate: true,
        fixedTime: true,
      },
    }),
  ]);
  const clock = (date: string, time: string) =>
    Temporal.PlainDateTime.from(date + "T" + time).toZonedDateTime(p.timezone)
      .epochMilliseconds;
  for (const [index, e] of events.entries()) {
    const s = +e.reservedFrom,
      f = +e.reservedUntil;
    const warn = (message: string) =>
      conflicts.push({ eventId: e.id, message });
    for (const other of events.slice(index + 1)) {
      if (!overlap(s, f, +other.reservedFrom, +other.reservedUntil)) continue;
      const reason = overlap(
        +e.startsAt,
        +e.endsAt,
        +other.startsAt,
        +other.endsAt,
      )
        ? "Event times overlap"
        : "Travel or preparation buffer overlaps";
      warn(reason + " · " + other.title);
      conflicts.push({ eventId: other.id, message: reason + " · " + e.title });
    }
    if (e.preparation && !e.prepMinutes)
      warn("Preparation requested without reserved preparation time.");
    if (!e.allDay) {
      const first = Temporal.PlainDate.from(
        localDate(e.reservedFrom, p.timezone),
      ).subtract({ days: 1 });
      const last = Temporal.PlainDate.from(
        localDate(e.reservedUntil, p.timezone),
      );
      for (
        let d = first;
        Temporal.PlainDate.compare(d, last) <= 0;
        d = d.add({ days: 1 })
      ) {
        const bed = clock(d.toString(), p.sleepFrom),
          wake = clock(
            (p.sleepFrom < p.sleepTo ? d : d.add({ days: 1 })).toString(),
            p.sleepTo,
          );
        if (overlap(s, f, bed, wake)) {
          warn("This commitment or its buffers overlap your sleep window.");
          break;
        }
      }
    }
    for (const t of tasks) {
      if (t.fixedDate && t.fixedTime) {
        const start = clock(t.fixedDate, t.fixedTime);
        if (overlap(s, f, start, start + t.minutes * 60000))
          warn("Fixed task conflict · " + t.title);
      }
      if (
        t.deadline &&
        t.deadline >= localDate(e.startsAt, p.timezone) &&
        t.deadline <= localDate(new Date(+e.endsAt - 1), p.timezone)
      )
        warn(
          "Task due during this event day · " + t.title + " · " + t.deadline,
        );
    }
    for (const plan of plans) {
      const slots = (plan.snapshot as unknown as Snapshot).slots;
      const impacted = slots.filter(
        (t) =>
          overlap(s, f, millis(t.start), millis(t.end)) ||
          tasks.some(
            (task) =>
              task.id === t.id &&
              task.sourceEventId === e.id &&
              millis(t.end) > s,
          ),
      );
      if (impacted.length)
        conflicts.push({
          eventId: e.id,
          message:
            plan.kind +
            " plan needs review · " +
            impacted.map((t) => t.title).join(", "),
          plan: {
            id: plan.id,
            kind: plan.kind as Kind,
            startOn: plan.startOn,
            selection: plan.selection,
          },
        });
    }
  }
  // Compare outstanding work due on a day to its remaining free availability.
  for (const date of new Set(
    tasks.map((t) => t.deadline).filter((d): d is string => !!d),
  )) {
    const relevant = events.filter(
      (e) =>
        localDate(e.reservedFrom, p.timezone) <= date &&
        localDate(new Date(+e.reservedUntil - 1), p.timezone) >= date,
    );
    if (!relevant.length) continue;
    const next = Temporal.PlainDate.from(date).add({ days: 1 }).toString();
    const windows =
      p.availableFrom < p.availableTo
        ? [[clock(date, p.availableFrom), clock(date, p.availableTo)]]
        : [
            [clock(date, "00:00"), clock(date, p.availableTo)],
            [clock(date, p.availableFrom), clock(next, "00:00")],
          ];
    let free = 0;
    for (const [start, end] of windows) {
      let cursor = Math.max(start, Date.now());
      for (const e of [...relevant].sort(
        (a, b) => +a.reservedFrom - +b.reservedFrom,
      )) {
        free += Math.max(0, Math.min(end, +e.reservedFrom) - cursor);
        cursor = Math.max(cursor, +e.reservedUntil);
      }
      free += Math.max(0, end - cursor);
    }
    const due = tasks.filter((t) => t.deadline === date);
    const required =
      due.reduce((n, t) => n + t.minutes, 0) +
      Math.max(0, due.length - 1) * p.breakMinutes;
    if (required > free / 60000)
      conflicts.push({
        eventId: relevant[0].id,
        message:
          date +
          " · " +
          required +
          " min of work and breaks due, " +
          Math.floor(free / 60000) +
          " min available that day. Plan work earlier or review deadlines.",
      });
  }
  return { events, conflicts };
}
export function prepDeadline(
  event: Pick<CalendarEvent, "reservedFrom">,
  zone: string,
) {
  return localDate(new Date(+event.reservedFrom - 1), zone);
}
