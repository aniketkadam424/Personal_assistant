import { z } from "zod";
import { day } from "./planning.js";
import { categories } from "./calendar.js";
export const recordKinds = [
  "Preference",
  "Decision",
  "Conversation summary",
  "Recommendation outcome",
  "Study",
  "Activity",
  "Entertainment",
  "Distraction",
  "Assessment",
  "Practical assessment",
  "Mistake",
  "Restriction",
] as const;
export type RecordKind = (typeof recordKinds)[number];
export const timeKinds: RecordKind[] = [
  "Study",
  "Activity",
  "Entertainment",
  "Distraction",
];
export const assessmentKinds: RecordKind[] = [
  "Assessment",
  "Practical assessment",
];
const text = z.string().trim().max(1800);
export const recordInput = z
  .strictObject({
    kind: z.enum(recordKinds),
    title: z.string().trim().min(1).max(150),
    details: text,
    recordedOn: day,
    minutes: z.number().int().min(1).max(1440).nullable(),
    answer: text.nullable(),
    score: z.number().int().min(0).max(100).nullable(),
    goalId: z.uuid().nullable(),
    taskId: z.uuid().nullable(),
    eventId: z.uuid().nullable(),
    turnId: z.uuid().nullable(),
  })
  .superRefine((r, ctx) => {
    if (timeKinds.includes(r.kind) !== (r.minutes !== null))
      ctx.addIssue({
        code: "custom",
        message: "Enter actual minutes for a time record.",
      });
    if (
      !assessmentKinds.includes(r.kind) &&
      (r.answer !== null || r.score !== null)
    )
      ctx.addIssue({
        code: "custom",
        message: "Scores and answers belong to assessments.",
      });
  });
export type RecordInput = z.infer<typeof recordInput>;
export type PersonalRecord = RecordInput & {
  id: string;
  revision: number;
  updatedAt: string;
  evaluation?: Evaluation | null;
  verifiedAt?: string | null;
  policy?: Policy | null;
};
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const chatAction = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("Calendar event"),
    title: z.string().trim().min(1).max(150),
    category: z.enum(categories),
    date: day,
    start: clock,
    end: clock,
  }),
  z.strictObject({
    kind: z.enum(["Daily plan", "Weekly plan"]),
    date: day,
    taskIds: z.array(z.uuid()).min(1).max(20),
    reason: z.string().trim().min(1).max(500),
  }),
]);
export type ChatAction = z.infer<typeof chatAction>;
export type ChatProposal = {
  action?: ChatAction;
  summary?: string;
  state?: "Pending" | "Applied" | "Dismissed";
  taskTitles?: string[];
  timezone?: string;
  baseId?: string | null;
  resultId?: string;
};

export const websiteHost = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
    "Enter a hostname such as learn.example.org.",
  );
export const focusModes = ["Normal focus", "Strict", "Free time"] as const;
export const disciplineSettings = z.strictObject({
  mode: z.enum(focusModes),
  globalStudyMinutes: z.number().int().min(0).max(1440),
  educationalSites: z
    .array(websiteHost)
    .max(100)
    .transform((v) => [...new Set(v)].sort()),
});
export type DisciplineSettings = z.infer<typeof disciplineSettings>;
export const initialDiscipline: DisciplineSettings = {
  mode: "Normal focus",
  globalStudyMinutes: 30,
  educationalSites: [],
};
export const assessmentPassScore = 80;
export const restrictionPolicy = z.strictObject({
  enabled: z.boolean().default(true),
  hostname: websiteHost.nullable().default(null),
  useGlobalStudy: z.boolean().default(false),
  accessMinutes: z.number().int().min(1).max(1440).default(15),
  minTaskPercent: z.number().int().min(0).max(100),
  minStudyMinutes: z.number().int().min(0).max(1440),
  requireVerified: z.boolean(),
  maxDistractionMinutes: z.number().int().min(0).max(1440).nullable(),
});
export type Policy = z.infer<typeof restrictionPolicy>;
export type Evaluation = {
  mode: string;
  phase: "Open" | "Reviewed";
  codeFeedback?: string;
  explanation?: string;
  results?: {
    values: number[];
    expected: number;
    actual: string;
    passed: boolean;
  }[];
  feedback?: string;
  followup?: string;
  passed?: number;
  total?: number;
};

export type DisciplineOverview = {
  settings: DisciplineSettings;
  revision: number;
  timezone: string;
  actual: {
    date: string;
    planned: number;
    completed: number;
    taskPercent: number;
    studyMinutes: number;
    distractionMinutes: number;
    verified: boolean;
    reviewed: boolean;
  };
  rules: {
    id: string;
    title: string;
    policy: Policy;
    eligible: boolean;
    exemption: string | null;
    reasons: string[];
    session: { id: string; expiresAt: string } | null;
  }[];
};
export type DisciplineEventItem = {
  id: string;
  ruleId: string | null;
  title: string;
  action: string;
  detail: string;
  createdAt: string;
  expiresAt: string | null;
  endedAt: string | null;
};
