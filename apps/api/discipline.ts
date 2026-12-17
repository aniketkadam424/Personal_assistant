import express from "express";
import type { Prisma, PrismaClient } from "@prisma/client";
import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import {
  assessmentPassScore,
  disciplineSettings,
  initialDiscipline,
  restrictionPolicy,
  type DisciplineOverview,
} from "../../packages/contracts/memory.js";
import { audit, requireRule, snap, write } from "./planning.js";

type Tx = Prisma.TransactionClient;
const revision = z.number().int().nonnegative();

export async function endSessions(tx: Tx, userId: string, ruleId?: string) {
  const now = new Date();
  await tx.disciplineEvent.updateMany({
    where: { userId, ruleId, endedAt: null, expiresAt: { gt: now } },
    data: { endedAt: now },
  });
}

export async function disciplineOverview(
  tx: Tx,
  userId: string,
  now = new Date(),
): Promise<DisciplineOverview> {
  const prefs = await tx.userPreferences.findUniqueOrThrow({
    where: { userId },
    select: {
      timezone: true,
      disciplineSettings: true,
      disciplineRevision: true,
    },
  });
  const settings = disciplineSettings.parse(
    prefs.disciplineSettings ?? initialDiscipline,
  );
  const date = Temporal.Instant.fromEpochMilliseconds(now.getTime())
    .toZonedDateTimeISO(prefs.timezone)
    .toPlainDate()
    .toString();
  const [records, plan, logged, assessed, sessions] = await Promise.all([
    tx.personalRecord.findMany({
      where: { userId, kind: "Restriction" },
      orderBy: [{ title: "asc" }, { id: "asc" }],
      select: { id: true, title: true, policy: true },
    }),
    tx.planVersion.findFirst({
      where: { userId, period: date, kind: "Daily", state: "Approved" },
      orderBy: { createdAt: "desc" },
    }),
    tx.personalRecord.groupBy({
      by: ["kind"],
      where: {
        userId,
        recordedOn: date,
        kind: { in: ["Study", "Entertainment", "Distraction"] },
      },
      _sum: { minutes: true },
    }),
    tx.personalRecord.findMany({
      where: {
        userId,
        recordedOn: date,
        kind: { in: ["Assessment", "Practical assessment"] },
        evaluation: { path: ["phase"], equals: "Reviewed" },
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select: { kind: true, taskId: true, score: true, verifiedAt: true },
    }),
    tx.disciplineEvent.findMany({
      where: { userId, expiresAt: { gt: now }, endedAt: null },
      select: { id: true, ruleId: true, expiresAt: true },
    }),
  ]);
  const ids = [
    ...new Set(plan ? snap(plan.snapshot).slots.map((s) => s.id) : []),
  ];
  const completedTasks = await tx.task.findMany({
    where: { userId, id: { in: ids }, status: "Completed" },
    select: { id: true, verification: true },
  });
  const completed = completedTasks.filter(
    (t) =>
      !t.verification ||
      (assessed.find((a) => a.taskId === t.id && a.kind === "Assessment")
        ?.score ?? 0) >= assessmentPassScore,
  ).length;
  const minutes = (kind: string) =>
    logged.find((l) => l.kind === kind)?._sum.minutes ?? 0;
  const actual = {
    date,
    planned: ids.length,
    completed,
    taskPercent: ids.length ? (100 * completed) / ids.length : 0,
    studyMinutes: minutes("Study"),
    distractionMinutes: minutes("Entertainment") + minutes("Distraction"),
    verified: !!assessed.find((a) => a.kind === "Practical assessment")
      ?.verifiedAt,
    reviewed:
      (assessed.find((a) => a.kind === "Assessment")?.score ?? 0) >=
      assessmentPassScore,
  };
  const rules = records.flatMap((r) => {
    const parsed = restrictionPolicy.safeParse(r.policy);
    if (!parsed.success) return [];
    const p = parsed.data,
      minimum = p.useGlobalStudy
        ? settings.globalStudyMinutes
        : p.minStudyMinutes;
    const reasons: string[] = [];
    if (actual.taskPercent < p.minTaskPercent)
      reasons.push(
        ids.length
          ? "Complete " + p.minTaskPercent + "% of today's approved tasks."
          : "Approve a daily plan to measure task completion.",
      );
    if (actual.studyMinutes < minimum)
      reasons.push(
        "Log " + (minimum - actual.studyMinutes) + " more study minutes.",
      );
    if (p.requireVerified && !actual.verified)
      reasons.push("Pass today's coding exercise.");
    if (!p.requireVerified && !actual.verified && !actual.reviewed)
      reasons.push(
        "Pass a coding exercise or score at least " +
          assessmentPassScore +
          "% on a local assessment today.",
      );
    if (settings.mode === "Strict" && !actual.reviewed)
      reasons.push(
        "Strict mode requires a passing interview or conceptual answer today.",
      );
    if (
      settings.mode !== "Free time" &&
      p.maxDistractionMinutes !== null &&
      actual.distractionMinutes > p.maxDistractionMinutes
    )
      reasons.push("Today's distraction limit has been exceeded.");
    const exemption = !p.enabled
      ? "Restriction disabled"
      : p.hostname && settings.educationalSites.includes(p.hostname)
        ? "Approved educational website"
        : null;
    const session = sessions.find((s) => s.ruleId === r.id);
    return [
      {
        id: r.id,
        title: r.title,
        policy: p,
        eligible: !exemption && !reasons.length,
        exemption,
        reasons: exemption ? [] : reasons,
        session: session?.expiresAt
          ? { id: session.id, expiresAt: session.expiresAt.toISOString() }
          : null,
      },
    ];
  });
  return {
    settings,
    timezone: prefs.timezone,
    revision: prefs.disciplineRevision,
    actual,
    rules,
  };
}

export function disciplineRoutes(db: PrismaClient) {
  const r = express.Router();
  r.get("/discipline/eligibility", async (_req, res) => {
    res.json(
      await db.$transaction((tx) => disciplineOverview(tx, res.locals.owner), {
        isolationLevel: "RepeatableRead",
      }),
    );
  });
  r.put("/discipline/settings", async (req, res) => {
    const { settings, expectedRevision } = z
      .strictObject({
        settings: disciplineSettings,
        expectedRevision: revision,
      })
      .parse(req.body);
    const userId = res.locals.owner;
    await write(db, userId, async (tx) => {
      const saved = await tx.userPreferences.updateMany({
        where: { userId, disciplineRevision: expectedRevision },
        data: {
          disciplineSettings: settings,
          disciplineRevision: { increment: 1 },
        },
      });
      requireRule(
        saved.count,
        "Focus settings changed. Reload them before saving.",
      );
      await endSessions(tx, userId);
      await tx.disciplineEvent.create({
        data: {
          userId,
          title: "Focus settings",
          action: "Updated",
          detail:
            settings.mode +
            " · shared study minimum " +
            settings.globalStudyMinutes +
            " minutes · " +
            settings.educationalSites.length +
            " educational sites. Existing sessions closed.",
        },
      });
      await audit(tx, userId, "Updated discipline settings");
    });
    res.sendStatus(204);
  });
  r.post("/discipline/rules/:id/access", async (req, res) => {
    const ruleId = z.uuid().parse(req.params.id),
      userId = res.locals.owner;
    z.strictObject({}).parse(req.body);
    const result = await write(db, userId, async (tx) => {
      const now = new Date();
      const overview = await disciplineOverview(tx, userId, now);
      const rule = overview.rules.find((r) => r.id === ruleId);
      requireRule(rule, "Restriction unavailable.");
      if (!rule.exemption && rule.eligible && rule.session)
        return { action: "Granted", expiresAt: rule.session.expiresAt };
      const action = rule.exemption
        ? "Exempt"
        : rule.eligible
          ? "Granted"
          : "Denied";
      const midnight = Temporal.PlainDate.from(overview.actual.date)
        .add({ days: 1 })
        .toZonedDateTime(overview.timezone).epochMilliseconds;
      const expiresAt =
        action === "Granted"
          ? new Date(
              Math.min(
                midnight,
                now.getTime() + 60000 * rule.policy.accessMinutes,
              ),
            )
          : null;
      const detail =
        rule.exemption ??
        (rule.reasons.length
          ? rule.reasons.join(" ")
          : overview.settings.mode +
            " · " +
            overview.actual.completed +
            "/" +
            overview.actual.planned +
            " approved tasks · " +
            overview.actual.studyMinutes +
            " study minutes · " +
            (overview.actual.verified ? "coding passed" : "assessment passed"));
      if (action === "Denied" && rule.session)
        await endSessions(tx, userId, ruleId);
      await tx.disciplineEvent.create({
        data: {
          userId,
          ruleId,
          title: rule.title,
          action,
          detail,
          expiresAt,
          createdAt: now,
        },
      });
      return { action, detail, expiresAt };
    });
    res.json(result);
  });
  r.post("/discipline/sessions/:id/end", async (req, res) => {
    const id = z.uuid().parse(req.params.id),
      userId = res.locals.owner;
    await write(db, userId, async (tx) => {
      const session = await tx.disciplineEvent.findFirst({
        where: { id, userId, action: "Granted" },
      });
      requireRule(session, "Session unavailable.");
      const now = new Date();
      if (session.endedAt || !session.expiresAt || session.expiresAt <= now)
        return;
      await tx.disciplineEvent.update({
        where: { id },
        data: { endedAt: now },
      });
      await tx.disciplineEvent.create({
        data: {
          userId,
          ruleId: session.ruleId,
          title: session.title,
          action: "Ended",
          detail: "Owner ended the access window.",
        },
      });
    });
    res.sendStatus(204);
  });
  r.get("/discipline/history", async (req, res) => {
    const { before, ruleId } = z
      .strictObject({
        before: z.uuid().optional(),
        ruleId: z.uuid().optional(),
      })
      .parse(req.query);
    const where = { userId: res.locals.owner, ruleId };
    if (before)
      requireRule(
        await db.disciplineEvent.count({ where: { ...where, id: before } }),
        "History entry unavailable.",
      );
    const rows = await db.disciplineEvent.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 31,
      ...(before && { cursor: { id: before }, skip: 1 }),
      omit: { userId: true },
    });
    res.json({
      events: rows.slice(0, 30),
      older: rows.length > 30 ? rows[29].id : null,
    });
  });
  return r;
}
