import { Temporal } from "@js-temporal/polyfill";
import {
  isTrip,
  type EventInput,
  type Repeat,
  type Ideas,
} from "../contracts/calendar.js";

export function localDate(value: Date | string, zone: string) {
  return Temporal.Instant.from(new Date(value).toISOString())
    .toZonedDateTimeISO(zone)
    .toPlainDate()
    .toString();
}
export function dayStart(day: string, zone: string) {
  return new Date(
    Temporal.PlainDate.from(day).toZonedDateTime(zone).epochMilliseconds,
  );
}
const minute = 60000;
function at(date: Temporal.PlainDate, clock: string, zone: string) {
  const wall = date.toPlainDateTime(clock);
  const value = wall.toZonedDateTime(zone);
  if (!value.toPlainDateTime().equals(wall))
    throw new RangeError(
      "This local time falls in a daylight-saving gap. Choose another time.",
    );
  return value.epochMilliseconds;
}
export function occurrences(input: EventInput, rule: Repeat) {
  const first = Temporal.PlainDate.from(input.startDate),
    last = Temporal.PlainDate.from(input.endDate);
  const days = first.until(last).days;
  if (days < 0 || days > 366)
    throw new RangeError("Choose an end date within one year of the start.");
  const stop =
    rule.frequency === "Once"
      ? first
      : rule.until
        ? Temporal.PlainDate.from(rule.until)
        : null;
  if (!stop || first.until(stop).days < 0 || first.until(stop).days > 730)
    throw new RangeError(
      "Set a repeat end date within two years of the first event.",
    );
  const result = [];
  for (let i = 0; ; i++) {
    const date =
      rule.frequency === "Monthly"
        ? first.add({ months: i })
        : first.add({ days: i * (rule.frequency === "Weekly" ? 7 : 1) });
    if (Temporal.PlainDate.compare(date, stop) > 0) break;
    if (rule.frequency === "Monthly" && date.day !== first.day) continue;
    const endDay = date.add({ days: days + (input.allDay ? 1 : 0) });
    let start: number, end: number;
    try {
      start = input.allDay
        ? dayStart(date.toString(), input.timezone).getTime()
        : at(date, input.startTime, input.timezone);
      end = input.allDay
        ? dayStart(endDay.toString(), input.timezone).getTime()
        : at(endDay, input.endTime, input.timezone);
    } catch (e) {
      if (i > 0 && e instanceof RangeError) continue;
      throw e;
    }
    if (end <= start) throw new RangeError("The end must follow the start.");
    if (result.length && result[result.length - 1].endsAt.getTime() > start)
      throw new RangeError(
        "Occurrences of this series would overlap. Shorten the event or choose a longer repeat interval.",
      );
    result.push({
      startsAt: new Date(start),
      endsAt: new Date(end),
      reservedFrom: new Date(
        start - (input.prepMinutes + input.travelBefore) * minute,
      ),
      reservedUntil: new Date(end + input.travelAfter * minute),
      remindAt:
        input.reminderMinutes === null
          ? null
          : new Date(start - input.reminderMinutes * minute),
    });
  }
  return result;
}
export function suggestedPrep(e: {
  title: string;
  category: string;
  preparation: string;
  location: string;
}): Ideas {
  const item = (title: string, minutes: number) => ({ title, minutes });
  const tasks =
    e.category === "Interview"
      ? [
          item("Research the role and organisation", 30),
          item("Rehearse a project walkthrough", 30),
          item("Run a mock interview", 45),
        ]
      : isTrip(e.category)
        ? [
            item("Confirm bookings and departure details", 20),
            item("Review deadlines before departure", 20),
            item("Pack and check essentials", 30),
          ]
        : e.category === "Meeting"
          ? [item("Review the agenda and prepare questions", 20)]
          : [item("Prepare for " + e.title.slice(0, 130), 15)];
  if (e.preparation) tasks.unshift(item(e.preparation.slice(0, 150), 30));
  if (e.location && !isTrip(e.category))
    tasks.push(item("Confirm the route and arrival time", 10));
  return {
    tasks,
    packing: isTrip(e.category)
      ? [
          "Travel documents",
          "Tickets and reservations",
          "Clothing",
          "Phone charger",
          ...(e.category === "Camping"
            ? ["Tent and sleeping bag", "Water and food"]
            : []),
        ]
      : [],
    rationale:
      "Starting suggestions based on the event category and preparation notes.",
  };
}
