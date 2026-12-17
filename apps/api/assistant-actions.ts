import { bounds } from "../../packages/domain/scheduling.js";
import type { PrismaClient } from "@prisma/client";
import express from "express";
import { z } from "zod";
import {
  chatAction,
  type ChatAction,
  type ChatProposal,
} from "../../packages/contracts/memory.js";
import { eventInput } from "../../packages/contracts/calendar.js";
import { planInput } from "../../packages/contracts/planning.js";
import { createCalendarEvent } from "./calendar.js";
import { audit, propose, requireRule, write } from "./planning.js";
import { Temporal } from "@js-temporal/polyfill";

export function actionRoutes(db: PrismaClient) {
  const r = express.Router();
  r.post("/assistant/chat/:id/decision", async (req, res) => {
    const userId = res.locals.owner,
      id = z.uuid().parse(req.params.id);
    const { approve } = z
      .strictObject({ approve: z.boolean() })
      .parse(req.body);
    const result = await write(db, userId, async (tx) => {
      const turn = await tx.consultation.findFirst({
        where: { id, userId, purpose: "Chat", state: "Answered" },
      });
      const draft = turn?.proposal as ChatProposal | null;
      requireRule(draft?.action, "This action is unavailable.");
      if (draft.state === (approve ? "Applied" : "Dismissed")) return draft;
      requireRule(
        draft.state === "Pending",
        "This action has already been decided.",
      );
      const action = chatAction.parse(draft.action);
      let resultId: string | undefined;
      if (approve) {
        const prefs = await tx.userPreferences.findUniqueOrThrow({
          where: { userId },
        });
        requireRule(
          prefs.timezone === draft.timezone,
          "Your timezone changed. Request a fresh proposal.",
        );
        if (action.kind === "Calendar event") {
          const event = eventInput.parse({
            title: action.title,
            category: action.category,
            timezone: prefs.timezone,
            startDate: action.date,
            endDate: action.date,
            startTime: action.start,
            endTime: action.end,
            importance: "Normal",
            fixed: true,
            allDay: false,
            goalId: null,
            notes: "",
            location: "",
            preparation: "",
            prepMinutes: 0,
            travelBefore: 0,
            travelAfter: 0,
            reminderMinutes: null,
          });
          const start = Temporal.PlainDateTime.from(
            action.date + "T" + action.start,
          ).toZonedDateTime(prefs.timezone);
          const end = Temporal.PlainDateTime.from(
            action.date + "T" + action.end,
          ).toZonedDateTime(prefs.timezone);
          requireRule(
            !(await tx.calendarEvent.count({
              where: {
                userId,
                cancelledAt: null,
                reservedFrom: { lt: new Date(end.epochMilliseconds) },
                reservedUntil: { gt: new Date(start.epochMilliseconds) },
              },
            })),
            "A calendar commitment overlaps this proposal. Choose another time.",
          );
          resultId = (
            await createCalendarEvent(
              tx,
              userId,
              event,
              { frequency: "Once", until: null },
              id,
            )
          ).id;
        } else {
          const kind = action.kind === "Weekly plan" ? "Weekly" : "Daily";
          const period = bounds(kind, action.date, prefs.weekStart).first;
          const base = await tx.planVersion.findFirst({
            where: { userId, kind, state: "Approved", period },
          });
          requireRule(
            (base?.id ?? null) === (draft.baseId ?? null),
            "Your daily plan changed. Request a fresh proposal.",
          );
          const version = await propose(
            tx,
            userId,
            planInput.parse({
              kind,
              date: action.date,
              taskIds: action.taskIds,
              reason: action.reason,
            }),
          );
          resultId = version.id;
        }
      }
      const updated: ChatProposal = {
        ...draft,
        state: approve ? "Applied" : "Dismissed",
        ...(resultId && { resultId }),
      };
      await tx.consultation.update({
        where: { id },
        data: { proposal: updated },
      });
      await audit(
        tx,
        userId,
        (approve ? "Approved" : "Dismissed") +
          " assistant action · " +
          action.kind,
      );
      return updated;
    });
    res.json(result);
  });
  return r;
}

export function reviewProposal(
  action: ChatAction | null | undefined,
  summary: string | null | undefined,
  context: {
    rhythm: { timezone: string; weekStart: number };
    tasks: { id: string; title: string }[];
    approvedPlans: { id: string; kind: string; period: string }[];
  },
): ChatProposal | undefined {
  const draft: ChatProposal = summary ? { summary } : {};
  if (action && action.kind !== "Calendar event") {
    const titles = action.taskIds.map(
      (id) => context.tasks.find((t) => t.id === id)?.title,
    );
    if (
      titles.every((t): t is string => !!t) &&
      new Set(action.taskIds).size === titles.length
    ) {
      draft.action = action;
      draft.taskTitles = titles;
      draft.baseId =
        context.approvedPlans.find(
          (p) =>
            p.kind === (action.kind === "Weekly plan" ? "Weekly" : "Daily") &&
            p.period ===
              bounds(
                action.kind === "Weekly plan" ? "Weekly" : "Daily",
                action.date,
                context.rhythm.weekStart,
              ).first,
        )?.id ?? null;
    }
  } else if (action && action.end > action.start) draft.action = action;
  if (draft.action) {
    draft.state = "Pending";
    draft.timezone = context.rhythm.timezone;
  }
  return Object.keys(draft).length ? draft : undefined;
}
