import type { ChatProposal } from "./memory.js";
import { z } from "zod";
export const levels = [
  "Life",
  "Yearly",
  "Long-term",
  "Short-term",
  "Very short-term",
  "Monthly",
  "Weekly",
  "Daily",
] as const;
export const parents: Record<(typeof levels)[number], readonly string[]> = {
  Life: [],
  Yearly: ["Life"],
  "Long-term": ["Life"],
  "Short-term": ["Life", "Long-term"],
  "Very short-term": ["Short-term", "Long-term"],
  Monthly: ["Short-term", "Long-term"],
  Weekly: ["Monthly"],
  Daily: ["Weekly"],
};
export const statuses = [
  "Not started",
  "In progress",
  "Completed",
  "Blocked",
  "Missed",
  "Cancelled",
] as const;
export const kinds = ["Monthly", "Weekly", "Daily"] as const;
export type Kind = (typeof kinds)[number];
const title = z.string().trim().min(1).max(150);
const note = z.string().trim().max(1500);
export const day = z.iso
  .date()
  .refine(
    (d) => d >= "2000-01-01" && d <= "2100-12-31",
    "Choose a date from 2000 through 2100.",
  );
const id = z.uuid();
export const goalInput = z.strictObject({
  title,
  level: z.enum(levels),
  parentId: id.nullable().optional(),
  description: z.string().trim().min(1).max(6000),
  expectedOutcome: z.string().trim().min(1).max(1500),
  priority: z.enum(["High", "Normal", "Low"]).default("Normal"),
  successCriteria: note.default(""),
  estimatedMinutes: z.number().int().min(1).max(1440).nullable().default(null),
  purpose: note.default(""),
  conditions: note.default(""),
  direction: note.default(""),
  targetYear: z.number().int().min(2000).max(2100).nullable().default(null),
  milestones: note.default(""),
  progressNotes: note.default(""),
  progress: z.number().int().min(0).max(100).default(0),
  deadline: day.nullable(),
});
export const goalStates = [
  "Active",
  "Completed",
  "Archived",
  "Cancelled",
] as const;
export const goalPreferences = z.strictObject({
  defaultGoalType: z.enum(["Weekly", "Daily"]),
  defaultGoalPriority: z.enum(["High", "Normal", "Low"]),
});
export function validateGoal(input: z.infer<typeof goalInput>) {
  if (["Weekly", "Daily"].includes(input.level) && !input.deadline)
    return "Choose a target date.";
  if (input.level === "Daily" && !input.estimatedMinutes)
    return "Enter the estimated minutes for this daily goal.";
  if (input.level === "Life" && (!input.purpose || !input.direction))
    return "Enter the purpose and long-term direction.";
  if (input.level === "Yearly" && !input.targetYear)
    return "Choose a target year.";
  return null;
}
export const taskInput = z
  .strictObject({
    title,
    description: note,
    category: title,
    goalId: id,
    priority: z.enum(["High", "Normal", "Low"]),
    minutes: z.number().int().min(1).max(1440),
    deadline: day.nullable(),
    fixedDate: day.nullable(),
    fixedTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .nullable(),
    dependencies: z.array(id).max(50),
    verification: z.boolean(),
  })
  .refine(
    (t) => !!t.fixedDate === !!t.fixedTime,
    "Enter both a fixed date and time.",
  );
export const statusInput = z.strictObject({
  status: z.enum(statuses),
  progress: z.number().int().min(0).max(100),
});
export const reasons = [
  "Time estimate",
  "Difficulty",
  "Missing knowledge",
  "Distraction",
  "Unexpected commitment",
  "Planning",
  "Procrastination",
  "Preparation",
] as const;
export const reviewInput = z.strictObject({
  reason: z.enum(reasons),
  explanation: title,
  minutes: z.number().int().min(1).max(1440),
});
export const planInput = z.strictObject({
  kind: z.enum(kinds),
  date: day,
  taskIds: z.array(id).max(150),
  reason: z.string().trim().min(1).max(500),
});
export const profileInput = z.strictObject({
  skills: note.min(1),
  experience: note.min(1),
  target: note.min(1),
  aiEnabled: z.boolean(),
  retentionDays: z.number().int().min(1).max(365),
});
export const growthDetailsInput = profileInput.pick({
  skills: true,
  experience: true,
  target: true,
});
export const modelName = z
  .string()
  .trim()
  .max(100)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]*$/)
  .refine(
    (v) =>
      !v.includes("..") &&
      !v.includes("//") &&
      !/(?:^|[:-])cloud(?:$|[-:])/i.test(v),
    "Choose a locally installed model.",
  );
export const aiSettingsInput = profileInput
  .pick({ aiEnabled: true, retentionDays: true })
  .extend({
    chatSharing: z.boolean(),
    aiModel: modelName,
    contextWindow: z.number().int().min(2048).max(4096),
    temperature: z.number().min(0).max(1),
  })
  .refine((v) => !v.chatSharing || v.aiEnabled, {
    message: "Enable local AI to use personal memory.",
  });
export const defaultAiSettings: z.infer<typeof aiSettingsInput> = {
  aiEnabled: false,
  chatSharing: false,
  retentionDays: 30,
  aiModel: "qwen3:1.7b",
  contextWindow: 4096,
  temperature: 0.3,
};
export type AiStatus = {
  memory?: { available: boolean; total: number; indexed: number };
  address: string;
  connected: boolean;
  available: boolean;
  models: string[];
  message: string;
  busy: boolean;
};
export const chatInput = z.strictObject({
  requestId: z.uuid(),
  message: z.string().trim().min(1).max(2500),
});
export type ChatTurn = {
  proposal: ChatProposal | null;
  id: string;
  question: string;
  advice: string;
  state: "Requested" | "Answered" | "Failed";
  createdAt: string;
};
export type ChatHistory = { turns: ChatTurn[]; older: string | null };
export const adviceInput = z.strictObject({
  advice: z.string().min(1).max(4000),
  monthly: title.optional(),
  weekly: title.optional(),
  monthlyDescription: note.optional(),
  weeklyDescription: note.optional(),
  alignment: note.optional(),
  progressEvidence: note.optional(),
  assessmentPrompt: note.optional(),
  prioritySuggestion: note.optional(),
  tasks: z
    .array(
      z.strictObject({
        title,
        minutes: z.number().int().min(1).max(480),
        priority: z.enum(["Low", "Normal", "High"]).optional(),
      }),
    )
    .min(1)
    .max(8),
});
export type Goal = z.infer<typeof goalInput> & {
  id: string;
  completed: boolean;
  state: (typeof goalStates)[number];
  revision: number;
  createdAt: string;
  completedAt: string | null;
};
export type Task = z.infer<typeof taskInput> & {
  id: string;
  status: string;
  progress: number;
  reviews: { reason: string; adjustment: string; explanation: string }[];
};
export type Slot = {
  id: string;
  title: string;
  date: string;
  start: string;
  end: string;
  minutes: number;
  fixed: boolean;
  goalId: string;
};
export type Snapshot = {
  slots: Slot[];
  issues: string[];
  timezone: string;
  goalContext?: {
    id: string;
    revision: number;
    title: string;
    description: string;
    expectedOutcome: string;
    successCriteria: string;
  }[];
};
export type Version = {
  id: string;
  kind: Kind;
  period: string;
  revision: number;
  state: string;
  baseId: string | null;
  parentIds: string[];
  restoredFrom: string | null;
  selection: string[];
  snapshot: Snapshot;
  rationale: string;
  createdAt: string;
  decidedAt: string | null;
};
export type Profile = z.infer<typeof profileInput> &
  z.infer<typeof aiSettingsInput>;
export type Advice = z.infer<typeof adviceInput>;
export type Planning = {
  goals: Goal[];
  goalPreferences: z.infer<typeof goalPreferences>;
  tasks: Task[];
  versions: Version[];
  profile: Profile | null;
  aiConfigured: boolean;
  consultations: {
    id: string;
    question: string;
    advice: string;
    state: string;
    proposal: { goalId: string; draft: Advice } | null;
  }[];
};

export type GoalHistory = {
  events: {
    id: string;
    goalId: string;
    action: string;
    createdAt: string;
    snapshot: Partial<Goal> & { message?: string };
  }[];
  earlier: { id: string; createdAt: string; action: string }[];
  reviews: {
    id: string;
    goalId: string;
    state: string;
    createdAt: string;
    advice: string;
    alignment?: string;
  }[];
};
