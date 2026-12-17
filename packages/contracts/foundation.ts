import { z } from "zod";

export const themes = ["system", "light", "dark"] as const;
const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a valid 24-hour time.");
export const timezone = z
  .string()
  .min(1)
  .max(100)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, "Choose a valid timezone.");

export const login = z.strictObject({
  email: z
    .email()
    .max(254)
    .transform((v) => v.toLowerCase()),
  password: z.string().min(1).max(128),
});
export const setup = login.extend({
  password: z.string().min(12, "Use at least 12 characters.").max(128),
  displayName: z.string().trim().min(1).max(60),
  token: z.string().length(64),
  timezone,
});
function intervals(from: string, to: string): [string, string][] {
  return from < to
    ? [[from, to]]
    : [
        [from, "24:00"],
        ["00:00", to],
      ];
}
export const preferences = z
  .strictObject({
    timezone,
    theme: z.enum(themes),
    weekStart: z.number().int().min(0).max(6),
    availableFrom: time,
    availableTo: time,
    sleepFrom: time,
    sleepTo: time,
    breakMinutes: z.number().int().min(1).max(120),
  })
  .superRefine((p, ctx) => {
    if (p.availableFrom === p.availableTo || p.sleepFrom === p.sleepTo)
      ctx.addIssue({
        code: "custom",
        message: "Each window needs a different start and end time.",
      });
    if (
      intervals(p.availableFrom, p.availableTo).some(([a, b]) =>
        intervals(p.sleepFrom, p.sleepTo).some(([c, d]) => a < d && c < b),
      )
    )
      ctx.addIssue({
        code: "custom",
        message: "Availability and sleep must have separate time windows.",
      });
  });
export type Preferences = z.infer<typeof preferences>;
export type Account = {
  id: string;
  email: string;
  displayName: string;
  preferences: Preferences & { onboarded: boolean };
};
export type Dashboard = {
  upcomingEvents: {
    id: string;
    title: string;
    startsAt: string;
    allDay: boolean;
    timezone: string;
  }[];
  slots: import("./planning.js").Slot[];
  goalCount: number;
  completedGoals: number;
  pending: number;
  recent: { id: string; action: string; createdAt: string }[];
};
