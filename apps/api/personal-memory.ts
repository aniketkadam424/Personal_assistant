import { Temporal } from "@js-temporal/polyfill";
import { day } from "../../packages/contracts/planning.js";
import { periodEvidence } from "./personal-context.js";
import express from "express";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  type Policy,
  recordInput,
  recordKinds,
  restrictionPolicy,
} from "../../packages/contracts/memory.js";
import { audit, requireRule, write } from "./planning.js";
import { endSessions } from "./discipline.js";
import { indexMemory } from "./semantic-memory.js";

function describePolicy(p: Policy) {
  const minimum = p.useGlobalStudy
    ? "shared study minimum"
    : p.minStudyMinutes + " study minutes";
  return [
    p.enabled ? "Enabled" : "Disabled",
    p.hostname ?? "Application",
    p.minTaskPercent + "% task completion",
    minimum,
    p.requireVerified ? "coding proof" : "assessment or coding proof",
    p.maxDistractionMinutes === null
      ? "no distraction limit"
      : p.maxDistractionMinutes + " minute distraction limit",
    p.accessMinutes + "-minute access",
  ].join(" · ");
}

export function memoryRoutes(db: PrismaClient) {
  const r = express.Router();
  r.get("/performance-period", async (req, res) => {
    const { from, through } = z
      .strictObject({ from: day, through: day })
      .parse(req.query);
    const first = Temporal.PlainDate.from(from),
      last = Temporal.PlainDate.from(through);
    requireRule(
      first.until(last).days >= 0 && first.until(last).days <= 365,
      "Choose a period of up to one year.",
    );
    res.json(await periodEvidence(db, res.locals.owner, first, last));
  });
  r.get("/memory", async (req, res) => {
    const { kinds, before, search } = z
      .strictObject({
        kinds: z
          .string()
          .transform((v) => v.split(","))
          .pipe(z.array(z.enum(recordKinds)).max(recordKinds.length))
          .optional(),
        before: z.uuid().optional(),
        search: z.string().trim().max(150).optional(),
      })
      .parse(req.query);
    const userId = res.locals.owner;
    const where = {
      userId,
      kind: kinds ? { in: kinds } : undefined,
      ...(search && {
        OR: ["title", "details", "answer"].map((key) => ({
          [key]: { contains: search, mode: "insensitive" },
        })),
      }),
    };
    if (before)
      requireRule(
        await db.personalRecord.findFirst({ where: { userId, id: before } }),
        "Record unavailable.",
      );
    const rows = await db.personalRecord.findMany({
      where,
      orderBy: [{ recordedOn: "desc" }, { id: "desc" }],
      take: 51,
      ...(before && { cursor: { id: before }, skip: 1 }),
    });
    res.json({
      records: rows.slice(0, 50),
      older: rows.length > 50 ? rows[49].id : null,
    });
  });
  const edit = async (req: express.Request, res: express.Response) => {
    const userId = res.locals.owner;
    const id = req.params.id ? z.uuid().parse(req.params.id) : null;
    const { record, revision, policy } = z
      .strictObject({
        record: recordInput,
        policy: restrictionPolicy.nullable().optional(),
        revision: z.number().int().positive().optional(),
      })
      .parse(req.body);
    const row = await write(db, userId, async (tx) => {
      if (record.goalId)
        requireRule(
          await tx.goal.findFirst({ where: { id: record.goalId, userId } }),
          "Choose a goal from your workspace.",
        );
      if (record.taskId) {
        const t = await tx.task.findFirst({
          where: { id: record.taskId, userId },
        });
        requireRule(
          t && (!record.goalId || record.goalId === t.goalId),
          "Choose a task linked to the selected goal.",
        );
      }
      if (record.eventId)
        requireRule(
          await tx.calendarEvent.findFirst({
            where: { id: record.eventId, userId },
          }),
          "Choose a calendar event from your workspace.",
        );
      if (record.turnId)
        requireRule(
          await tx.consultation.findFirst({
            where: {
              id: record.turnId,
              userId,
              state: { notIn: ["Expired", "Forgotten"] },
            },
          }),
          "The source conversation or recommendation is unavailable.",
        );
      const prior = id
        ? await tx.personalRecord.findFirst({
            where: { id, userId, revision },
            select: { kind: true, title: true, policy: true },
          })
        : null;
      if (id)
        requireRule(
          revision && prior,
          "This record changed. Reload it before saving.",
        );
      requireRule(
        !policy || record.kind === "Restriction",
        "A policy belongs to a restriction.",
      );
      const policyData =
        record.kind !== "Restriction" || policy === null
          ? Prisma.DbNull
          : policy;
      const effectivePolicy = restrictionPolicy.safeParse(
        policyData === undefined ? prior?.policy : policyData,
      );
      if (record.kind === "Restriction" && effectivePolicy.success) {
        const host = effectivePolicy.data.hostname;
        const candidates = await tx.personalRecord.findMany({
          where: {
            userId,
            kind: "Restriction",
            ...(id && { id: { not: id } }),
            ...(host
              ? { policy: { path: ["hostname"], equals: host } }
              : { title: { equals: record.title, mode: "insensitive" } }),
          },
          select: { policy: true },
        });
        requireRule(
          !candidates.some((c) => {
            const p = restrictionPolicy.safeParse(c.policy);
            return p.success && p.data.hostname === host;
          }),
          "A restriction already exists for this target. Edit that restriction instead.",
        );
      }
      const row = id
        ? await tx.personalRecord.update({
            where: { id, userId, revision },
            data: {
              ...record,
              policy: policyData,
              evaluation: Prisma.DbNull,
              verifiedAt: null,
              revision: { increment: 1 },
            },
          })
        : await tx.personalRecord.create({
            data: { ...record, policy: policyData, userId },
          });
      if (row.kind === "Restriction" || prior?.kind === "Restriction") {
        await endSessions(tx, userId, row.id);
        await tx.disciplineEvent.create({
          data: {
            userId,
            ruleId: row.id,
            title: row.kind === "Restriction" ? row.title : prior!.title,
            action:
              row.kind !== "Restriction"
                ? "Removed"
                : prior?.kind === "Restriction"
                  ? "Edited"
                  : "Created",
            detail:
              row.kind !== "Restriction"
                ? "Restriction removed."
                : !effectivePolicy.success
                  ? "Saved without access conditions."
                  : describePolicy(effectivePolicy.data),
          },
        });
      }
      await audit(
        tx,
        userId,
        (id ? "Edited " : "Recorded ") + record.kind.toLowerCase(),
      );
      return row;
    });
    await indexMemory(db, row);
    res.status(id ? 200 : 201).json(row);
  };
  r.post("/memory", edit);
  r.put("/memory/:id", edit);
  r.delete("/memory/:id", async (req, res) => {
    const { revision } = z
      .strictObject({ revision: z.number().int().positive() })
      .parse(req.body);
    await write(db, res.locals.owner, async (tx) => {
      const rule = await tx.personalRecord.findFirst({
        where: {
          id: z.uuid().parse(req.params.id),
          userId: res.locals.owner,
          kind: "Restriction",
          revision,
        },
        select: { id: true, title: true },
      });
      if (rule) {
        await endSessions(tx, res.locals.owner, rule.id);
        await tx.disciplineEvent.create({
          data: {
            userId: res.locals.owner,
            ruleId: rule.id,
            title: rule.title,
            action: "Removed",
            detail: "Restriction removed.",
          },
        });
      }
      requireRule(
        (
          await tx.personalRecord.deleteMany({
            where: {
              id: z.uuid().parse(req.params.id),
              userId: res.locals.owner,
              revision,
            },
          })
        ).count,
        "Record unavailable or changed.",
      );
      await audit(tx, res.locals.owner, "Removed personal memory record");
    });
    res.sendStatus(204);
  });
  r.get("/personal-data/export", async (_req, res) => {
    const userId = res.locals.owner;
    const data = await db.$transaction(
      async (tx) => ({
        exportedAt: new Date(),
        preferences: await tx.userPreferences.findUnique({ where: { userId } }),
        profile: await tx.growthProfile.findUnique({ where: { userId } }),
        goals: await tx.goal.findMany({
          where: { userId },
          include: { events: true },
        }),
        tasks: await tx.task.findMany({
          where: { userId },
          include: { reviews: true, prerequisites: true, statusHistory: true },
        }),
        calendar: await tx.calendarEvent.findMany({
          where: { userId },
          include: { packing: true },
        }),
        plans: await tx.planVersion.findMany({ where: { userId } }),
        consultations: await tx.consultation.findMany({
          where: { userId, state: { notIn: ["Forgotten", "Expired"] } },
        }),
        personalRecords: await tx.personalRecord.findMany({
          where: { userId },
        }),
        disciplineHistory: await tx.disciplineEvent.findMany({
          where: { userId },
        }),
        activityHistory: await tx.auditEvent.findMany({ where: { userId } }),
      }),
      { isolationLevel: "RepeatableRead" },
    );
    res.attachment("dayframe-personal-data.json").json(data);
  });
  r.delete("/personal-data", async (req, res) => {
    z.strictObject({
      confirmation: z.literal("Erase my personal records"),
    }).parse(req.body);
    const userId = res.locals.owner;
    await write(db, userId, async (tx) => {
      requireRule(
        !(await tx.consultation.count({
          where: {
            userId,
            state: "Requested",
            createdAt: { gt: new Date(Date.now() - 120000) },
          },
        })),
        "Wait for the active AI request to finish.",
      );
      await tx.disciplineEvent.deleteMany({ where: { userId } });
      await tx.userPreferences.update({
        where: { userId },
        data: {
          disciplineSettings: Prisma.DbNull,
          disciplineRevision: { increment: 1 },
        },
      });
      await tx.personalRecord.deleteMany({ where: { userId } });
      await tx.task.deleteMany({ where: { userId } });
      await tx.calendarEvent.deleteMany({ where: { userId } });
      await tx.planVersion.deleteMany({ where: { userId } });
      await tx.goal.updateMany({
        where: { userId, parentId: { not: null } },
        data: { parentId: null },
      });
      await tx.goal.deleteMany({ where: { userId } });
      await tx.consultation.updateMany({
        where: { userId },
        data: {
          state: "Forgotten",
          question: "",
          advice: "",
          proposal: Prisma.DbNull,
        },
      });
      await tx.growthProfile.deleteMany({ where: { userId } });
      await tx.auditEvent.deleteMany({ where: { userId } });
      await audit(tx, userId, "Owner erased personal records");
    });
    res.sendStatus(204);
  });
  return r;
}
