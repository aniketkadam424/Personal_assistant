import express from "express";
import { type PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  goalInput,
  goalPreferences,
  goalStates,
  parents,
  validateGoal,
} from "../../packages/contracts/planning.js";
import { write, audit, requireRule, PlanningError } from "./planning.js";

export function goalRoutes(db: PrismaClient) {
  const r = express.Router();
  r.put("/goal-preferences", async (req, res) => {
    const data = goalPreferences.parse(req.body);
    await db.userPreferences.update({
      where: { userId: res.locals.owner },
      data,
    });
    res.sendStatus(204);
  });
  r.get("/goal-history", async (_req, res) => {
    const userId = res.locals.owner;
    const events = await db.goalEvent.findMany({
      where: { goal: { userId } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const earlier = await db.auditEvent.findMany({
      where: {
        userId,
        OR: [
          { action: { contains: "goal ·" } },
          { action: { startsWith: "Owner approved roadmap" } },
        ],
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true, action: true },
    });
    const profile = await db.growthProfile.findUnique({
      where: { userId },
      select: { retentionDays: true },
    });
    const retained = await db.consultation.findMany({
      where: {
        userId,
        state: { in: ["Proposed", "Accepted"] },
        createdAt: {
          gte: new Date(Date.now() - (profile?.retentionDays ?? 30) * 86400000),
        },
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        proposal: true,
        state: true,
        createdAt: true,
        advice: true,
      },
    });
    const reviews = retained.flatMap((row) => {
      const info = z
        .object({
          goalId: z.uuid(),
          draft: z.object({ alignment: z.string().optional() }),
        })
        .safeParse(row.proposal);
      return info.success
        ? [
            {
              id: row.id,
              goalId: info.data.goalId,
              state: row.state,
              createdAt: row.createdAt,
              advice: row.advice,
              alignment: info.data.draft.alignment,
            },
          ]
        : [];
    });
    res.json({ events, earlier, reviews });
  });
  r.post("/goals", async (req, res) => {
    const data = goalInput.parse(req.body);
    const issue = validateGoal(data);
    if (issue) throw new PlanningError(issue, 400);
    const userId = res.locals.owner;
    const goal = await write(db, userId, async (tx) => {
      if (data.parentId) {
        const parent = await tx.goal.findFirst({
          where: { id: data.parentId, userId, state: "Active" },
        });
        requireRule(
          parent && parents[data.level].includes(parent.level),
          "Choose a compatible active parent.",
        );
      }
      const g = await tx.goal.create({ data: { ...data, userId } });
      await audit(
        tx,
        userId,
        "Owner approved " + g.level.toLowerCase() + " goal · " + g.title,
      );
      return g;
    });
    res.status(201).json(goal);
  });
  r.patch("/goals/:id", async (req, res) => {
    const id = z.uuid().parse(req.params.id),
      userId = res.locals.owner;
    // Full edits and state-only commands share a version guard. Parent links and
    // goal horizons remain stable through both operations.
    const edit = goalInput
      .omit({ level: true, parentId: true })
      .extend({ revision: z.number().int().positive() });
    const transition = z.strictObject({
      state: z.enum(goalStates),
      revision: z.number().int().positive(),
    });
    const command = z.union([transition, edit]).parse(req.body);
    await write(db, userId, async (tx) => {
      const g = await tx.goal.findFirst({
        where: { id, userId },
        include: { parent: true },
      });
      requireRule(g, "Goal unavailable.");
      requireRule(
        g.revision === command.revision,
        "This goal changed. Refresh and review the latest version.",
      );
      const revision = { increment: 1 };
      if ("state" in command) {
        const state = command.state;
        requireRule(
          state !== "Active" || !g.parent || g.parent.state === "Active",
          "Reopen the parent goal first.",
        );
        if (state !== "Active")
          requireRule(
            !(await tx.task.count({
              where: {
                goalId: id,
                status: { notIn: ["Completed", "Cancelled"] },
              },
            })) &&
              !(await tx.goal.count({
                where: { parentId: id, state: "Active" },
              })),
            "Finish or move open tasks and child goals first.",
          );
        await tx.goal.update({
          where: { id },
          data: {
            state,
            revision,
            completed: state === "Completed",
            progress:
              state === "Completed"
                ? 100
                : state === "Active" && g.completed
                  ? 0
                  : g.progress,
            completedAt:
              state === "Completed"
                ? (g.completedAt ?? new Date())
                : state === "Active"
                  ? null
                  : g.completedAt,
          },
        });
      } else {
        const { revision: previous, ...data } = command;
        const issue = validateGoal({
          ...data,
          level: goalInput.shape.level.parse(g.level),
        });
        if (issue) throw new PlanningError(issue, 400);
        await tx.goal.update({ where: { id }, data: { ...data, revision } });
      }
      await audit(tx, userId, "Owner updated goal · " + g.title);
    });
    res.sendStatus(204);
  });
  return r;
}
