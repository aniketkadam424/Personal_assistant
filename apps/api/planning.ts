import { memoryIndexStatus, reindexPage } from "./semantic-memory.js";
import express from "express";
import { reservations } from "./calendar-data.js";
import { goalRoutes } from "./goals.js";
import { type PrismaClient, Prisma } from "@prisma/client";
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import {
  taskInput,
  statusInput,
  reviewInput,
  planInput,
  profileInput,
  aiSettingsInput,
  defaultAiSettings,
  growthDetailsInput,
  type Snapshot,
  type Kind,
} from "../../packages/contracts/planning.js";
import { bounds, schedule } from "../../packages/domain/scheduling.js";
import { localStatus } from "./ai-provider.js";
import { assistantRoutes } from "./planning-assistant.js";

export class PlanningError extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}
export function requireRule(ok: unknown, message: string): asserts ok {
  if (!ok) throw new PlanningError(message);
}
type Tx = Prisma.TransactionClient;
export function write<T>(
  db: PrismaClient,
  userId: string,
  fn: (tx: Tx) => Promise<T>,
) {
  return db.$transaction(async (tx) => {
    // Serialize governance decisions, including the first revision of a period.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId}::uuid FOR UPDATE`;
    return fn(tx);
  });
}
export async function audit(tx: Tx, userId: string, action: string) {
  await tx.auditEvent.create({ data: { userId, action } });
}
async function work(tx: Tx, userId: string) {
  const rows = await tx.task.findMany({
    where: { userId },
    include: {
      sourceEvent: {
        select: { reservedFrom: true, cancelledAt: true, title: true },
      },
      prerequisites: true,
      reviews: { orderBy: { createdAt: "desc" } },
    },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(({ prerequisites, ...t }) => ({
    ...t,
    finishBefore:
      t.sourceEvent && !t.sourceEvent.cancelledAt
        ? t.sourceEvent.reservedFrom.getTime() / 60000
        : undefined,
    dependencies: prerequisites.map((d) => d.prerequisiteId),
  }));
}
export const snap = (value: Prisma.JsonValue) => value as unknown as Snapshot;
async function build(tx: Tx, userId: string, input: z.infer<typeof planInput>) {
  const p = await tx.userPreferences.findUniqueOrThrow({ where: { userId } });
  requireRule(
    p.onboarded,
    "Save availability and rest preferences in Settings first.",
  );
  const period = bounds(input.kind, input.date, p.weekStart);
  const tasks = await work(tx, userId);
  const goals = await tx.goal.findMany({ where: { userId } });
  const contextIds = new Set<string>();
  const goalById = new Map(goals.map((g) => [g.id, g]));
  for (const task of tasks) {
    let goal = goalById.get(task.goalId);
    while (goal) {
      if (input.taskIds.includes(task.id)) contextIds.add(goal.id);
      const target =
        goal.deadline ?? (goal.targetYear ? goal.targetYear + "-12-31" : null);
      if (target && (!task.deadline || target < task.deadline))
        task.deadline = target;
      if (goal.state !== "Active" && input.taskIds.includes(task.id))
        throw new PlanningError(
          "Reopen the archived work under " +
            goal.title +
            " before scheduling.",
        );
      goal = goal.parentId ? goalById.get(goal.parentId) : undefined;
    }
  }
  requireRule(
    new Set(input.taskIds).size === input.taskIds.length &&
      input.taskIds.every((id) => tasks.some((t) => t.id === id)),
    "Choose current tasks from your workspace.",
  );
  const active = await tx.planVersion.findMany({
    where: { userId, state: "Approved" },
  });
  const base = active.find(
    (v) => v.kind === input.kind && v.period === period.first,
  );
  requireRule(
    input.taskIds.length || base,
    "Select work for the initial plan.",
  );
  const parentKind = input.kind === "Daily" ? "Weekly" : "Monthly";
  const allowed = new Map<string, Set<string>>();
  const parentIds: string[] = [];
  if (input.kind !== "Monthly") {
    for (const parent of active.filter((v) => v.kind === parentKind)) {
      // Weekly and daily scopes refer to exact, current ancestor versions.
      if (parent.parentIds.some((id) => !active.some((v) => v.id === id)))
        continue;
      let used = false;
      for (const s of snap(parent.snapshot).slots) {
        if (!input.taskIds.includes(s.id)) continue;
        const parentBounds = bounds(parentKind, parent.period, p.weekStart);
        if (
          input.kind === "Daily"
            ? s.date !== input.date
            : parentBounds.first > period.last ||
              parentBounds.last < period.first
        )
          continue;
        used = true;
        const days = allowed.get(s.id) ?? new Set<string>();
        // Changing a day assigned by the weekly plan needs a weekly revision.
        if (input.kind === "Daily") days.add(s.date);
        else
          for (let i = 0; i < period.days; i++) {
            const day = Temporal.PlainDate.from(period.first)
              .add({ days: i })
              .toString();
            if (day >= parentBounds.first && day <= parentBounds.last)
              days.add(day);
          }
        allowed.set(s.id, days);
      }
      if (used) parentIds.push(parent.id);
    }
    requireRule(
      input.taskIds.every((id) => allowed.has(id)),
      "Approve the parent plan for these tasks and dates first.",
    );
  }
  for (const v of active.filter(
    (v) => v.kind === input.kind && v.period !== period.first,
  )) {
    requireRule(
      !snap(v.snapshot).slots.some((s) => input.taskIds.includes(s.id)),
      "A selected task already belongs to another approved " +
        input.kind.toLowerCase() +
        " plan. Revise that assignment first.",
    );
  }
  const result = schedule(
    input.kind,
    input.date,
    input.taskIds,
    tasks,
    p,
    input.kind === "Monthly" ? null : allowed,
    Date.now(),
    await reservations(tx, userId, input.kind, input.date, p),
  );
  return {
    period: period.first,
    parentIds: parentIds.sort(),
    base,
    snapshot: {
      ...result,
      goalContext: goals
        .filter((g) => contextIds.has(g.id))
        .map(
          ({
            id,
            revision,
            title,
            description,
            expectedOutcome,
            successCriteria,
          }) => ({
            id,
            revision,
            title,
            description,
            expectedOutcome,
            successCriteria,
          }),
        ),
    },
  };
}
export async function propose(
  tx: Tx,
  userId: string,
  input: z.infer<typeof planInput>,
  restoreId?: string,
) {
  const calc = await build(tx, userId, input);
  if (restoreId) {
    const old = await tx.planVersion.findFirstOrThrow({
      where: { id: restoreId, userId },
    });
    requireRule(
      sameSlots(snap(old.snapshot), calc.snapshot),
      "Current constraints have changed. Generate a fresh proposal.",
    );
  }
  const latest = await tx.planVersion.aggregate({
    where: { userId, kind: input.kind, period: calc.period },
    _max: { revision: true },
  });
  const routine =
    input.kind === "Daily" &&
    !restoreId &&
    calc.base &&
    calc.snapshot.issues.length === 0 &&
    calc.parentIds.join() === calc.base.parentIds.join() &&
    routineChange(snap(calc.base.snapshot), calc.snapshot);
  if (routine)
    await tx.planVersion.update({
      where: { id: calc.base!.id },
      data: { state: "Superseded" },
    });
  const version = await tx.planVersion.create({
    data: {
      userId,
      kind: input.kind,
      period: calc.period,
      startOn: input.date,
      revision: (latest._max.revision ?? 0) + 1,
      state: routine ? "Approved" : "Draft",
      decidedAt: routine ? new Date() : null,
      baseId: calc.base?.id,
      parentIds: calc.parentIds,
      selection: input.taskIds,
      snapshot: calc.snapshot,
      rationale: input.reason,
      restoredFrom: restoreId,
    },
  });
  await audit(
    tx,
    userId,
    (routine ? "Routine same-day adjustment approved" : "Plan proposed") +
      " · " +
      input.kind +
      " · " +
      calc.period +
      " · v" +
      version.revision,
  );
  return version;
}
function sameSlots(a: Snapshot, b: Snapshot) {
  return (
    (!a.goalContext ||
      a.goalContext.every((g) =>
        b.goalContext?.some(
          (next) => next.id === g.id && next.revision === g.revision,
        ),
      )) &&
    a.timezone === b.timezone &&
    a.slots.length === b.slots.length &&
    a.slots.every((slot, i) => {
      const next = b.slots[i];
      return (
        slot.id === next.id &&
        slot.title === next.title &&
        slot.date === next.date &&
        slot.start === next.start &&
        slot.end === next.end &&
        slot.fixed === next.fixed &&
        slot.goalId === next.goalId
      );
    }) &&
    !b.issues.length
  );
}
function routineChange(a: Snapshot, b: Snapshot) {
  return (
    (!a.goalContext ||
      a.goalContext.every((g) =>
        b.goalContext?.some(
          (next) => next.id === g.id && next.revision === g.revision,
        ),
      )) &&
    a.timezone === b.timezone &&
    a.slots.length === b.slots.length &&
    b.slots.every((s) => {
      const old = a.slots.find((o) => o.id === s.id);
      return (
        old &&
        old.date === s.date &&
        old.minutes === s.minutes &&
        old.fixed === s.fixed &&
        old.goalId === s.goalId &&
        (!s.fixed || old.start === s.start)
      );
    })
  );
}
// Calendar changes can authorize only a same-day move inside an existing
// daily plan. Cross-day, scope and fixed-time changes stay in owner review.
export async function reconcileReservations(
  tx: Tx,
  userId: string,
  intervals: { reservedFrom: Date; reservedUntil: Date }[],
  title: string,
) {
  const versions = await tx.planVersion.findMany({
    where: { userId, kind: "Daily", state: "Approved" },
  });
  for (const v of versions) {
    if (
      !snap(v.snapshot).slots.some((s) =>
        intervals.some(
          (e) =>
            Date.parse(s.start) < +e.reservedUntil &&
            +e.reservedFrom < Date.parse(s.end),
        ),
      )
    )
      continue;
    const input = {
      kind: "Daily" as const,
      date: v.startOn,
      taskIds: v.selection,
      reason: "Adjust flexible work around " + title,
    };
    try {
      const c = await build(tx, userId, input);
      if (
        !c.snapshot.issues.length &&
        c.parentIds.join() === v.parentIds.join() &&
        routineChange(snap(v.snapshot), c.snapshot)
      )
        await propose(tx, userId, input);
    } catch (err) {
      if (!(err instanceof PlanningError)) throw err;
    }
  }
}
export function planningRoutes(db: PrismaClient) {
  const r = express.Router();
  r.get("/planning", async (_req, res) => {
    const userId = res.locals.owner as string;
    const [goals, tasks, versions, profile] = await Promise.all([
      db.goal.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
      work(db, userId),
      db.planVersion.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
      }),
      db.growthProfile.findUnique({ where: { userId } }),
    ]);
    if (profile)
      await db.consultation.updateMany({
        where: {
          userId,
          purpose: { not: "Chat" },
          createdAt: {
            lt: new Date(Date.now() - profile.retentionDays * 86400000),
          },
          state: { not: "Requested" },
          question: { not: "" },
        },
        data: {
          question: "",
          advice: "",
          proposal: Prisma.DbNull,
          state: "Expired",
        },
      });
    const consultations = await db.consultation.findMany({
      where: {
        userId,
        purpose: "Roadmap",
        state: { notIn: ["Expired", "Forgotten"] },
      },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    res.json({
      goals,
      goalPreferences: await db.userPreferences.findUniqueOrThrow({
        where: { userId },
        select: { defaultGoalType: true, defaultGoalPriority: true },
      }),
      tasks,
      versions,
      profile,
      consultations,
      aiConfigured: (await localStatus(profile?.aiModel)).available,
    });
  });
  r.put("/growth-profile", async (req, res) => {
    const data = profileInput.parse(req.body),
      userId = res.locals.owner;
    await write(db, userId, (tx) =>
      tx.growthProfile.upsert({
        where: { userId },
        update: { ...data, ...(data.aiEnabled ? {} : { chatSharing: false }) },
        create: { userId, ...data },
      }),
    );
    res.sendStatus(204);
  });
  r.put("/growth-profile/details", async (req, res) => {
    const data = growthDetailsInput.parse(req.body);
    const userId = res.locals.owner;
    await write(db, userId, (tx) =>
      tx.growthProfile.upsert({
        where: { userId },
        update: data,
        create: { userId, ...defaultAiSettings, ...data },
      }),
    );
    res.sendStatus(204);
  });
  r.get("/assistant/status", async (req, res) => {
    const p = await db.growthProfile.findUnique({
      where: { userId: res.locals.owner },
    });
    res.json({
      ...(await localStatus(p?.aiModel)),
      memory: await memoryIndexStatus(
        db,
        res.locals.owner,
        p?.aiModel ?? defaultAiSettings.aiModel,
      ),
    });
  });
  r.post("/assistant/memory-index", async (_req, res) => {
    const userId = res.locals.owner,
      p = await db.growthProfile.findUnique({ where: { userId } });
    requireRule(
      p?.aiEnabled && p.chatSharing,
      "Enable local AI and personal memory first.",
    );
    const status = await localStatus(p.aiModel);
    requireRule(status.available, status.message);
    const before = await memoryIndexStatus(db, userId, p.aiModel);
    const after = await reindexPage(db, userId, p.aiModel);
    requireRule(
      after.available &&
        (after.indexed === after.total || after.indexed > before.indexed),
      "The local model could not embed these records. Check model support and try again.",
    );
    res.json(after);
  });
  r.put("/assistant/settings", async (req, res) => {
    const data = aiSettingsInput.parse(req.body);
    const userId = res.locals.owner;
    await write(db, userId, (tx) =>
      tx.growthProfile.upsert({
        where: { userId },
        update: data,
        create: { userId, skills: "", experience: "", target: "", ...data },
      }),
    );
    res.sendStatus(204);
  });
  r.use(goalRoutes(db));
  r.post("/tasks", saveTask);
  r.put("/tasks/:id", saveTask);
  async function saveTask(req: express.Request, res: express.Response) {
    const { dependencies, ...data } = taskInput.parse(req.body),
      userId = res.locals.owner;
    const id = req.params.id ? z.uuid().parse(req.params.id) : undefined;
    const saved = await write(db, userId, async (tx) => {
      requireRule(
        await tx.goal.findFirst({
          where: { id: data.goalId, userId, state: "Active" },
        }),
        "Choose an active goal.",
      );
      const tasks = await work(tx, userId);
      const old = tasks.find((t) => t.id === id);
      requireRule(!id || old, "Task unavailable.");
      requireRule(
        !old || !["Completed", "Cancelled"].includes(old.status),
        "Reopen this task before editing.",
      );
      requireRule(
        dependencies.every((d) => tasks.some((t) => t.id === d)) &&
          new Set(dependencies).size === dependencies.length,
        "Choose distinct dependencies from this workspace.",
      );
      const seen = new Set<string>();
      function reaches(key: string): boolean {
        if (key === id) return true;
        if (seen.has(key)) return false;
        seen.add(key);
        return !!tasks.find((t) => t.id === key)?.dependencies.some(reaches);
      }
      requireRule(
        !dependencies.some(reaches),
        "This dependency would create a cycle.",
      );
      if (data.fixedDate && data.deadline)
        requireRule(
          data.fixedDate <= data.deadline,
          "Fixed date falls after the deadline.",
        );
      const t = id
        ? await tx.task.update({ where: { id }, data })
        : await tx.task.create({ data: { ...data, userId } });
      await tx.taskDependency.deleteMany({ where: { taskId: t.id } });
      await tx.taskDependency.createMany({
        data: dependencies.map((prerequisiteId) => ({
          taskId: t.id,
          prerequisiteId,
        })),
      });
      await audit(
        tx,
        userId,
        (id ? "Task edited" : "Task added") + " · " + t.title,
      );
      return t;
    });
    res.status(id ? 200 : 201).json(saved);
  }
  r.post("/tasks/:id/status", async (req, res) => {
    const data = statusInput.parse(req.body),
      userId = res.locals.owner,
      id = z.uuid().parse(req.params.id);
    await write(db, userId, async (tx) => {
      const task = await tx.task.findFirst({
        where: { id, userId },
        include: { prerequisites: { include: { prerequisite: true } } },
      });
      requireRule(task, "Task unavailable.");
      requireRule(
        task.status !== "Missed" || data.status === "Cancelled",
        "Review the missed task before rescheduling it.",
      );
      if (["Completed", "In progress"].includes(data.status))
        requireRule(
          task.prerequisites.every(
            (d) => d.prerequisite.status === "Completed",
          ),
          "Finish prerequisite tasks first.",
        );
      await tx.task.update({
        where: { id },
        data: {
          status: data.status,
          progress:
            data.status === "Completed"
              ? 100
              : data.status === "Not started"
                ? 0
                : Math.min(99, data.progress),
        },
      });
      await audit(
        tx,
        userId,
        "Task " + data.status.toLowerCase() + " · " + task.title,
      );
    });
    res.sendStatus(204);
  });
  r.post("/tasks/:id/review", async (req, res) => {
    const data = reviewInput.parse(req.body),
      userId = res.locals.owner,
      id = z.uuid().parse(req.params.id);
    await write(db, userId, async (tx) => {
      const task = await tx.task.findFirst({ where: { id, userId } });
      requireRule(
        task?.status === "Missed",
        "Only missed tasks can be reviewed.",
      );
      const guidance =
        data.reason === "Missing knowledge" ||
        data.reason === "Difficulty" ||
        data.reason === "Preparation"
          ? "Review prerequisites or add a preparation task before retrying."
          : "Review the estimate and rebuild the weekly plan within the remaining availability.";
      const check = await tx.userPreferences.findUniqueOrThrow({
        where: { userId },
      });
      const date = Temporal.Now.plainDateISO(check.timezone).toString();
      const tasks = await work(tx, userId);
      const revised = tasks.map((t) =>
        t.id === id
          ? { ...t, status: "Not started", minutes: data.minutes }
          : t,
      );
      const weekly = schedule(
        "Weekly",
        date,
        [id],
        revised,
        check,
        null,
        Date.now(),
        await reservations(tx, userId, "Weekly", date, check),
      );
      const monthly = schedule(
        "Monthly",
        date,
        [id],
        revised,
        check,
        null,
        Date.now(),
        await reservations(tx, userId, "Monthly", date, check),
      );
      const adjustment =
        guidance +
        " Revised estimate: " +
        data.minutes +
        " min (previously " +
        task.minutes +
        "). " +
        [
          ["Weekly", weekly],
          ["Monthly", monthly],
        ]
          .map(([label, v]) => {
            const plan = v as Snapshot;
            return (
              label +
              " capacity check: " +
              (plan.issues[0] ??
                "earliest available start " + plan.slots[0].date) +
              "."
            );
          })
          .join(" ");
      await tx.missedReview.create({
        data: {
          taskId: id,
          reason: data.reason,
          explanation: data.explanation,
          previousMinutes: task.minutes,
          revisedMinutes: data.minutes,
          adjustment,
        },
      });
      await tx.task.update({
        where: { id },
        data: { minutes: data.minutes, status: "Not started", progress: 0 },
      });
      await audit(tx, userId, "Missed task reviewed · " + task.title);
    });
    res.sendStatus(204);
  });
  r.post("/plans", async (req, res) =>
    res
      .status(201)
      .json(
        await write(db, res.locals.owner, (tx) =>
          propose(tx, res.locals.owner, planInput.parse(req.body)),
        ),
      ),
  );
  r.post("/plans/:id/:action", async (req, res) => {
    const userId = res.locals.owner,
      id = z.uuid().parse(req.params.id),
      action = z
        .enum(["approve", "reject", "restore"])
        .parse(req.params.action);
    const result = await write(db, userId, async (tx) => {
      const v = await tx.planVersion.findFirst({ where: { id, userId } });
      requireRule(v, "Version unavailable.");
      const input = {
        kind: v.kind as Kind,
        date: v.startOn,
        taskIds: v.selection,
        reason: "Restore version " + v.revision,
      };
      if (action === "restore") {
        requireRule(
          v.state === "Superseded",
          "Choose a previously approved version.",
        );
        return propose(tx, userId, input, id);
      }
      requireRule(
        v.state === "Draft",
        "This version has already been decided.",
      );
      if (action === "approve") {
        const c = await build(tx, userId, input);
        requireRule(
          (c.base?.id ?? null) === v.baseId &&
            c.parentIds.join() === v.parentIds.join(),
          "The approved plan changed. Create a new proposal.",
        );
        requireRule(
          sameSlots(snap(v.snapshot), c.snapshot),
          "Resolve unplaced work or changed constraints and generate a new proposal.",
        );
        if (c.base)
          await tx.planVersion.update({
            where: { id: c.base.id },
            data: { state: "Superseded" },
          });
      }
      await audit(
        tx,
        userId,
        "Owner " +
          (action === "approve" ? "approved" : "rejected") +
          " " +
          v.kind +
          " · " +
          v.period +
          " · v" +
          v.revision,
      );
      return tx.planVersion.update({
        where: { id },
        data: {
          state: action === "approve" ? "Approved" : "Rejected",
          decidedAt: new Date(),
        },
      });
    });
    res.json(result);
  });
  r.use(assistantRoutes(db));
  return r;
}
