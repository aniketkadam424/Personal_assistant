import { z } from "zod";
import { day, type Kind } from "./planning.js";
import { timezone } from "./foundation.js";
export const categories = [
  "Personal",
  "Interview",
  "Meeting",
  "Deadline",
  "Family",
  "Gym",
  "Routine",
  "Travel",
  "Vacation",
  "Camping",
] as const;
export const repeats = ["Once", "Daily", "Weekly", "Monthly"] as const;
export const isTrip = (category: string) =>
  ["Travel", "Vacation", "Camping"].includes(category);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const minutes = z.number().int().min(0).max(1440);
const title = z.string().trim().min(1).max(150);
export const eventInput = z.strictObject({
  title,
  category: z.enum(categories),
  location: z.string().trim().max(300),
  notes: z.string().trim().max(2000),
  importance: z.enum(["High", "Normal", "Low"]),
  fixed: z.boolean(),
  allDay: z.boolean(),
  timezone,
  startDate: day,
  endDate: day,
  startTime: clock,
  endTime: clock,
  goalId: z.uuid().nullable(),
  preparation: z.string().trim().max(1500),
  prepMinutes: minutes,
  travelBefore: minutes,
  travelAfter: minutes,
  reminderMinutes: z.number().int().min(0).max(10080).nullable(),
});
export const recurrence = z.strictObject({
  frequency: z.enum(repeats),
  until: day.nullable(),
});
export const prepItem = z.strictObject({
  title,
  minutes: z.number().int().min(1).max(480),
});
export const prepIdeas = z.strictObject({
  tasks: z.array(prepItem).min(1).max(12),
  packing: z.array(z.string().trim().min(1).max(120)).max(25),
  rationale: z.string().max(1500),
});
export type Ideas = z.infer<typeof prepIdeas>;
export type EventInput = z.infer<typeof eventInput>;
export type Repeat = z.infer<typeof recurrence>;
export type EventRow = Omit<
  EventInput,
  "startDate" | "endDate" | "startTime" | "endTime"
> & {
  id: string;
  revision: number;
  startsAt: string;
  endsAt: string;
  reservedFrom: string;
  reservedUntil: string;
  seriesId: string | null;
  recurrence: Repeat["frequency"];
  repeatUntil: string | null;
};
export type Conflict = {
  eventId: string;
  message: string;
  plan?: { id: string; kind: Kind; startOn: string; selection: string[] };
};
export type CalendarFeed = { events: EventRow[]; conflicts: Conflict[] };
export type EventDetail = EventRow & {
  ideaSource: string;
  packing: { id: string; label: string; packed: boolean }[];
  tasks: { id: string; title: string; status: string; minutes: number }[];
  ideas: Ideas;
  beforeDeparture: { id: string; title: string; deadline: string | null }[];
  conflicts: Conflict[];
};
export type Reminder = {
  id: string;
  title: string;
  startsAt: string;
  remindAt: string;
};
