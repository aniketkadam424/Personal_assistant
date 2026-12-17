import { disciplineOverview } from "./discipline.js";
import { Temporal } from "@js-temporal/polyfill";
import {
  recordKinds,
  type RecordKind,
} from "../../packages/contracts/memory.js";
import { semanticIds, type QueryVector } from "./semantic-memory.js";
import { localDate } from "../../packages/domain/calendar.js";
import type { CalendarEvent, Prisma } from "@prisma/client";
import { bounds } from "../../packages/domain/scheduling.js";
import type { Kind } from "../../packages/contracts/planning.js";
import { requireRule, snap } from "./planning.js";

function calendarWindow(
  message: string,
  today: Temporal.PlainDate,
  weekStart: number,
) {
  const day = (date: Temporal.PlainDate) => ({ first: date, last: date });
  const iso = message.match(/\b\d{4}-\d{2}-\d{2}\b/g);
  if (
    iso?.length &&
    iso.every((value) => value >= "2000-01-01" && value <= "2100-12-31")
  ) {
    try {
      const first = Temporal.PlainDate.from(iso[0]);
      const last = iso[1] ? Temporal.PlainDate.from(iso[1]) : first;
      return {
        first,
        last: Temporal.PlainDate.compare(first, last) <= 0 ? last : first,
      };
    } catch {
      /* Use the surrounding planning window for an invalid date. */
    }
  }
  const period = /\b(last|this|next) (week|month)\b/i.exec(message);
  if (period) {
    const offset = { last: -1, this: 0, next: 1 }[period[1].toLowerCase()] ?? 0;
    const weekly = period[2].toLowerCase() === "week";
    const date = today.add(weekly ? { weeks: offset } : { months: offset });
    const range = bounds(
      weekly ? "Weekly" : "Monthly",
      date.toString(),
      weekStart,
    );
    return {
      first: Temporal.PlainDate.from(range.first),
      last: Temporal.PlainDate.from(range.last),
    };
  }
  if (/\byesterday\b/i.test(message)) return day(today.subtract({ days: 1 }));
  if (/\btomorrow\b/i.test(message)) return day(today.add({ days: 1 }));
  if (/\btoday\b/i.test(message)) return day(today);
  const weekday = [
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
  ].findIndex((name) => new RegExp("\\b" + name + "\\b", "i").test(message));
  if (weekday >= 0) {
    const forward = (weekday + 1 - today.dayOfWeek + 7) % 7;
    const days = /\blast\b/i.test(message) ? forward - 7 : forward;
    return day(today.add({ days }));
  }
  return { first: today, last: today.add({ days: 13 }) };
}

const common = new Set(
  "what which where when would could should about that this have with work does from need some will today tomorrow yesterday next last week month goals tasks plan plans goal task calendar event events help tell please daily weekly into learn focus mistakes performance schedule planning".split(
    " ",
  ),
);
function keywords(message: string) {
  const words = message.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return [...new Set(words.filter((word) => !common.has(word)))].slice(0, 6);
}

const goalFields = {
  id: true,
  level: true,
  title: true,
  description: true,
  expectedOutcome: true,
  deadline: true,
  priority: true,
  progress: true,
  progressNotes: true,
  revision: true,
  createdAt: true,
  purpose: true,
  direction: true,
  milestones: true,
  targetYear: true,
  parent: { select: { title: true } },
} as const;
const taskFields = {
  id: true,
  title: true,
  description: true,
  category: true,
  status: true,
  progress: true,
  minutes: true,
  deadline: true,
  fixedDate: true,
  fixedTime: true,
  priority: true,
  verification: true,
  goalId: true,
  sourceEventId: true,
  createdAt: true,
  prerequisites: {
    select: { prerequisite: { select: { title: true, status: true } } },
  },
  goal: { select: { title: true } },
} as const;
const eventFields = {
  id: true,
  title: true,
  category: true,
  timezone: true,
  allDay: true,
  fixed: true,
  startsAt: true,
  endsAt: true,
  reservedFrom: true,
  reservedUntil: true,
  preparation: true,
  location: true,
  notes: true,
  updatedAt: true,
  goalId: true,
  goal: { select: { title: true } },
} as const;

function distinct<T extends { id: string }>(rows: T[], limit: number) {
  return [...new Map(rows.map((row) => [row.id, row])).values()].slice(
    0,
    limit,
  );
}

// Project owner records to a bounded prompt. Account, session, billing and authentication
// records never enter the provider payload.
export async function personalContext(
  tx: Prisma.TransactionClient,
  userId: string,
  message: string,
  anchor: { goalId?: string; eventId?: string; vector?: QueryVector } = {},
) {
  const rhythm = await tx.userPreferences.findUniqueOrThrow({
    where: { userId },
    select: {
      timezone: true,
      weekStart: true,
      availableFrom: true,
      availableTo: true,
      sleepFrom: true,
      sleepTo: true,
      breakMinutes: true,
    },
  });
  const today = Temporal.Now.plainDateISO(rhythm.timezone);
  const history = await tx.consultation.findMany({
    where: { userId, purpose: "Chat", state: "Answered" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 8,
    select: { question: true, advice: true },
  });
  const followup =
    /^(why|how so|what about|tell me more|elaborate|explain that|what next|how would|and |yes\b)/i.test(
      message,
    );
  const subject =
    message + (followup && history.length ? " " + history[0].question : "");
  const performance =
    /progress|productiv|performance|mistake|miss|weak|disciplin|assessment|learn|study|interview|career|roadmap|review|wast|distract|entertain|track/i.test(
      subject,
    );
  const scheduling =
    /schedul|calendar|event|plan|today|tomorrow|yesterday|week|month|interview|trip|vacation|time|deadline|availab|commitment|prepar|productiv|performance|progress/i.test(
      subject,
    ) || !!anchor.eventId;
  const growth =
    performance ||
    scheduling ||
    /goal|career|skill|objective|work|task|priorit/i.test(subject) ||
    !!anchor.goalId;
  const window = calendarWindow(subject, today, rhythm.weekStart);
  if (
    /productiv|performance|trend|missed|wast/i.test(subject) &&
    !/\d{4}-\d{2}-\d{2}|today|tomorrow|yesterday|(this|last|next) (week|month)/i.test(
      subject,
    )
  ) {
    window.first = today.subtract({ days: 6 });
    window.last = today;
  }

  const topic = /\b(interview|vacation|camping|trip)\b/i
    .exec(subject)?.[1]
    .toLowerCase();
  if (
    topic &&
    !/\d{4}-\d{2}-\d{2}|today|tomorrow|yesterday|week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday/i.test(
      subject,
    )
  ) {
    const category =
      topic === "trip"
        ? { in: ["Travel", "Vacation", "Camping"] }
        : { equals: topic, mode: "insensitive" as const };
    const next = await tx.calendarEvent.findFirst({
      where: {
        userId,
        cancelledAt: null,
        endsAt: { gt: new Date() },
        category,
      },
      orderBy: { startsAt: "asc" },
      select: { startsAt: true },
    });
    if (next)
      window.last = Temporal.PlainDate.from(
        localDate(next.startsAt, rhythm.timezone),
      );
  }
  const from = new Date(
    window.first.toZonedDateTime(rhythm.timezone).epochMilliseconds,
  );
  const until = new Date(
    window.last
      .add({ days: 1 })
      .toZonedDateTime(rhythm.timezone).epochMilliseconds,
  );
  const dateRange = {
    gte: window.first.toString(),
    lte: window.last.toString(),
  };
  const words = keywords(subject);
  const contains = (word: string) => ({
    contains: word,
    mode: "insensitive" as const,
  });
  const titleMatches = words.map((word) => ({ title: contains(word) }));
  const goalBase = { userId, state: "Active" };
  const eventBase = { userId, cancelledAt: null };
  const recent = { createdAt: "desc" as const };
  const byDeadline = [{ deadline: "asc" as const }, recent];
  const [
    profile,
    matchingGoals,
    dueGoals,
    daily,
    weekly,
    objectives,
    matchingTasks,
    datedTasks,
    tasks,
    events,
    matchingEvents,
    plans,
    statusCounts,
    reviews,
    goalHistory,
    taskHistory,
  ] = await Promise.all([
    growth
      ? tx.growthProfile.findUnique({
          where: { userId },
          select: { target: true, skills: true, experience: true },
        })
      : null,
    growth
      ? tx.goal.findMany({
          where: {
            ...goalBase,
            OR: [
              ...(anchor.goalId ? [{ id: anchor.goalId }] : []),
              ...titleMatches,
              ...words.map((word) => ({ description: contains(word) })),
            ],
          },
          select: goalFields,
          orderBy: byDeadline,
          take: 4,
        })
      : [],
    growth
      ? tx.goal.findMany({
          where: { ...goalBase, deadline: dateRange },
          select: goalFields,
          orderBy: byDeadline,
          take: 6,
        })
      : [],
    growth
      ? tx.goal.findMany({
          where: { ...goalBase, level: "Daily" },
          select: goalFields,
          orderBy: byDeadline,
          take: 4,
        })
      : [],
    growth
      ? tx.goal.findMany({
          where: { ...goalBase, level: "Weekly" },
          select: goalFields,
          orderBy: byDeadline,
          take: 4,
        })
      : [],
    growth
      ? tx.goal.findMany({
          where: { ...goalBase, level: { notIn: ["Weekly", "Daily"] } },
          select: goalFields,
          orderBy: recent,
          take: 4,
        })
      : [],
    growth
      ? tx.task.findMany({
          where: {
            userId,
            OR: [
              ...titleMatches,
              ...words.map((word) => ({ goal: { title: contains(word) } })),
            ],
          },
          select: taskFields,
          orderBy: recent,
          take: 6,
        })
      : [],
    growth
      ? tx.task.findMany({
          where: {
            userId,
            OR: [{ deadline: dateRange }, { fixedDate: dateRange }],
          },
          select: taskFields,
          orderBy: byDeadline,
          take: 6,
        })
      : [],
    growth
      ? tx.task.findMany({
          where: { userId, status: { notIn: ["Completed", "Cancelled"] } },
          select: taskFields,
          orderBy: byDeadline,
          take: 8,
        })
      : [],
    scheduling
      ? tx.calendarEvent.findMany({
          where: {
            ...eventBase,
            reservedFrom: { lt: until },
            reservedUntil: { gt: from },
          },
          select: eventFields,
          orderBy: { startsAt: "asc" },
          take: 14,
        })
      : [],
    scheduling
      ? tx.calendarEvent.findMany({
          where: {
            ...eventBase,
            OR: [
              ...titleMatches,
              ...(anchor.eventId ? [{ id: anchor.eventId }] : []),
            ],
          },
          select: eventFields,
          orderBy: { startsAt: "desc" },
          take: 4,
        })
      : [],
    scheduling
      ? tx.planVersion.findMany({
          where: {
            userId,
            state: "Approved",
            period: {
              gte: window.first.subtract({ days: 31 }).toString(),
              lte: window.last.toString(),
            },
          },
          select: {
            id: true,
            kind: true,
            period: true,
            revision: true,
            snapshot: true,
            decidedAt: true,
            rationale: true,
          },
          orderBy: { period: "asc" },
          take: 100,
        })
      : [],
    growth
      ? tx.task.groupBy({ by: ["status"], where: { userId }, _count: true })
      : [],
    performance
      ? tx.missedReview.findMany({
          where: { task: { userId } },
          orderBy: recent,
          take: 6,
          select: {
            task: { select: { title: true } },
            reason: true,
            explanation: true,
            adjustment: true,
            previousMinutes: true,
            revisedMinutes: true,
            createdAt: true,
          },
        })
      : [],
    performance
      ? tx.goalEvent.findMany({
          where: { goal: { userId } },
          orderBy: recent,
          take: 8,
          select: {
            goal: { select: { title: true } },
            action: true,
            snapshot: true,
            createdAt: true,
          },
        })
      : [],
    performance
      ? tx.auditEvent.findMany({
          where: {
            userId,
            OR: [
              "Task completed ·",
              "Task in progress ·",
              "Task blocked ·",
              "Task missed ·",
              "Missed task reviewed ·",
            ].map((prefix) => ({ action: { startsWith: prefix } })),
          },
          select: { action: true, createdAt: true },
          orderBy: recent,
          take: 8,
        })
      : [],
  ]);
  const affectedGoals = [
    ...new Set([
      ...matchingGoals.map((g) => g.id),
      ...(anchor.goalId ? [anchor.goalId] : []),
    ]),
  ];
  const relatedPlans = affectedGoals.length
    ? await tx.$queryRaw<
        {
          id: string;
          kind: string;
          period: string;
          title: string;
          currentRevision: number;
          plannedRevision: number;
        }[]
      >`
    SELECT p.id,p.kind,p.period,g.title,g.revision AS "currentRevision",(context->>'revision')::int AS "plannedRevision"
    FROM "PlanVersion" p CROSS JOIN LATERAL jsonb_array_elements(COALESCE(p.snapshot->'goalContext','[]'::jsonb)) context
    JOIN "Goal" g ON g.id::text=context->>'id' AND g."userId"=${userId}::uuid
    WHERE p."userId"=${userId}::uuid AND p.state='Approved' AND g.id::text=ANY(${affectedGoals}::text[])
    ORDER BY (g.revision<>(context->>'revision')::int) DESC,p."createdAt" DESC LIMIT 12`
    : [];
  const memory = await relatedMemory(
    tx,
    userId,
    subject,
    words,
    window,
    performance,
    anchor,
    matchingGoals.map((g) => g.id),
    matchingTasks.map((t) => t.id),
    matchingEvents.map((e) => e.id),
  );
  const goalVersions = await tx.goal.findMany({
    where: {
      userId,
      id: {
        in: [
          ...new Set(
            plans.flatMap((p) =>
              (snap(p.snapshot).goalContext ?? []).map((g) => g.id),
            ),
          ),
        ],
      },
    },
    select: { id: true, revision: true },
  });
  const revisions = new Map(goalVersions.map((g) => [g.id, g.revision]));
  const discipline =
    /disciplin|restriction|eligib|unlock|entertainment access|can I (?:use|open|watch|play|access)|access window|focus mode|free.time mode/i.test(
      subject,
    )
      ? await disciplineOverview(tx, userId)
      : null;
  const asksAboutTarget = (r: {
    title: string;
    policy: { hostname: string | null };
  }) =>
    [r.title, r.policy.hostname].some(
      (t) => t && subject.toLowerCase().includes(t.toLowerCase()),
    );
  return {
    ...(discipline && {
      focusMode: discipline.settings.mode,
      dailyEligibility: discipline.actual,
      restrictionDecisions: discipline.rules
        .sort((a, b) => Number(asksAboutTarget(b)) - Number(asksAboutTarget(a)))
        .slice(0, 12)
        .map((r) => ({
          target: r.title,
          status:
            r.exemption ??
            (r.eligible
              ? r.session
                ? "Active session"
                : "Eligible"
              : "Restricted"),
          reasons: r.reasons,
          expiresAt: r.session?.expiresAt,
        })),
    }),
    ...memory,
    relatedPlans,
    retrievedFor: { growth, scheduling, performance },
    evidenceGuide:
      "A verifiedAt timestamp indicates backend coding tests passed. Reviewed assessment feedback is a local model evaluation. Other learning notes, durations, scores and task completion are owner-entered. Plan slots and minutes are estimates. Application timestamps and approval decisions are system-recorded. Missing logs are unknown. Treat comparisons as associations, not proven causes.",
    question: message,
    today: today.toString(),
    rhythm,
    growthProfile: profile,
    recentConversation: history.reverse().map((turn) => ({
      question: turn.question,
      answer: turn.advice.slice(0, 1600),
    })),
    approvedGoals: distinct(
      [...matchingGoals, ...dueGoals, ...daily, ...weekly, ...objectives],
      22,
    ).map(
      ({
        description,
        expectedOutcome,
        progressNotes,
        purpose,
        direction,
        milestones,
        ...goal
      }) => ({
        ...goal,
        purpose: purpose.slice(0, 250),
        direction: direction.slice(0, 250),
        milestones: milestones.slice(0, 250),
        description: description.slice(0, 450),
        expectedOutcome: expectedOutcome.slice(0, 250),
        progressNotes: progressNotes.slice(0, 250),
      }),
    ),
    tasks: distinct([...matchingTasks, ...datedTasks, ...tasks], 20).map(
      ({ description, ...task }) => ({
        ...task,
        description: description.slice(0, 350),
      }),
    ),
    calendarWindow: {
      from: window.first.toString(),
      through: window.last.toString(),
    },
    calendarEvents: distinct([...matchingEvents, ...events], 18).map(
      ({ notes, preparation, ...event }) => ({
        ...event,
        notes: notes.slice(0, 300),
        preparation: preparation.slice(0, 300),
      }),
    ),
    approvedPlans: plans
      .filter(
        (p) =>
          bounds(p.kind as Kind, p.period, rhythm.weekStart).last >=
          window.first.toString(),
      )
      .slice(0, 20)
      .map((p) => ({
        id: p.id,
        decidedAt: p.decidedAt,
        decision: p.rationale,
        changedGoals: (snap(p.snapshot).goalContext ?? [])
          .filter((g) => revisions.get(g.id) !== g.revision)
          .map((g) => g.title),
        kind: p.kind,
        period: p.period,
        revision: p.revision,
        slots: snap(p.snapshot)
          .slots.filter(
            (s) =>
              s.date >= window.first.toString() &&
              s.date <= window.last.toString(),
          )
          .slice(0, 12)
          .map(({ title, start, end, fixed }) => ({
            title,
            start,
            end,
            fixed,
          })),
      })),
    taskStatusTotals: statusCounts.map((s) => ({
      status: s.status,
      count: s._count,
    })),
    recentMissedTaskReviews: reviews,
    recentTaskActivity: taskHistory,
    recentGoalHistory: goalHistory.map(({ snapshot, ...entry }) => {
      const fields =
        snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)
          ? snapshot
          : {};
      return {
        ...entry,
        progress: fields.progress,
        state: fields.state,
        progressNotes:
          typeof fields.progressNotes === "string"
            ? fields.progressNotes.slice(0, 300)
            : undefined,
      };
    }),
  };
}

async function relatedMemory(
  tx: Prisma.TransactionClient,
  userId: string,
  subject: string,
  words: string[],
  period: { first: Temporal.PlainDate; last: Temporal.PlainDate },
  performance: boolean,
  anchor: { goalId?: string; eventId?: string; vector?: QueryVector },
  goals: string[],
  tasks: string[],
  events: string[],
) {
  const kinds: RecordKind[] = [
    "Preference",
    "Decision",
    "Conversation summary",
    "Recommendation outcome",
  ];
  if (performance) kinds.push(...recordKinds.filter((k) => !kinds.includes(k)));
  if (/restriction|policy|unlock/i.test(subject)) kinds.push("Restriction");
  const lexical = words.flatMap((word) =>
    ["title", "details", "answer"].map((key) => ({
      [key]: { contains: word, mode: "insensitive" },
    })),
  );
  const ids = await semanticIds(tx, userId, anchor.vector ?? null);
  const fields = {
    id: true,
    kind: true,
    title: true,
    details: true,
    answer: true,
    score: true,
    minutes: true,
    policy: true,
    evaluation: true,
    verifiedAt: true,
    recordedOn: true,
    updatedAt: true,
    goalId: true,
    taskId: true,
    eventId: true,
    turnId: true,
  } as const;
  const recent = [
    { recordedOn: "desc" as const },
    { updatedAt: "desc" as const },
  ];
  const retention = await tx.growthProfile.findUnique({
    where: { userId },
    select: { retentionDays: true },
  });
  const since = new Date(
    Date.now() - (retention?.retentionDays ?? 30) * 86400000,
  );
  const [
    matches,
    personal,
    learning,
    olderTurns,
    decisions,
    currentPeriod,
    previousPeriod,
  ] = await Promise.all([
    tx.personalRecord.findMany({
      where: {
        userId,
        OR: [
          ...lexical,
          { id: { in: ids } },
          { goalId: { in: anchor.goalId ? [anchor.goalId, ...goals] : goals } },
          { taskId: { in: tasks } },
          {
            eventId: {
              in: anchor.eventId ? [anchor.eventId, ...events] : events,
            },
          },
        ],
      },
      orderBy: recent,
      take: 12,
      select: fields,
    }),
    tx.personalRecord.findMany({
      where: { userId, kind: { in: kinds.slice(0, 4) } },
      orderBy: recent,
      take: 8,
      select: fields,
    }),
    performance
      ? tx.personalRecord.findMany({
          where: { userId, kind: { in: kinds.slice(4) } },
          orderBy: recent,
          take: 12,
          select: fields,
        })
      : [],
    tx.consultation.findMany({
      where: {
        userId,
        purpose: "Chat",
        state: "Answered",
        OR: words.flatMap((w) => [
          { question: { contains: w, mode: "insensitive" as const } },
          { advice: { contains: w, mode: "insensitive" as const } },
        ]),
      },
      orderBy: { createdAt: "desc" },
      take: 4,
      select: { question: true, advice: true, createdAt: true },
    }),
    tx.consultation.findMany({
      where: {
        userId,
        purpose: { not: "Chat" },
        createdAt: { gte: since },
        state: { in: ["Proposed", "Accepted"] },
      },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        id: true,
        question: true,
        state: true,
        advice: true,
        createdAt: true,
        purpose: true,
        proposal: true,
      },
    }),
    performance ? periodEvidence(tx, userId, period.first, period.last) : null,
    performance
      ? periodEvidence(
          tx,
          userId,
          period.first.subtract({
            days: period.first.until(period.last).days + 1,
          }),
          period.first.subtract({ days: 1 }),
        )
      : null,
  ]);
  const rank = (row: (typeof matches)[number]) => {
    const sourceLink =
      (anchor.eventId && row.eventId === anchor.eventId ? 10 : 0) +
      (anchor.goalId && row.goalId === anchor.goalId ? 8 : 0);
    const learningWeight =
      performance &&
      ["Assessment", "Practical assessment", "Mistake"].includes(row.kind)
        ? 5
        : 0;
    const wordHits = words.filter((w) =>
      (row.title + " " + row.details).toLowerCase().includes(w),
    ).length;
    return (
      sourceLink + learningWeight + wordHits + (ids.includes(row.id) ? 2 : 0)
    );
  };
  const selected = distinct([...matches, ...personal, ...learning], 28).sort(
    (a, b) => rank(b) - rank(a),
  );
  return {
    personalRecords: selected.map((r) => ({
      ...r,
      evaluation:
        r.evaluation &&
        typeof r.evaluation === "object" &&
        !Array.isArray(r.evaluation)
          ? {
              phase: r.evaluation.phase,
              feedback: r.evaluation.feedback,
              mode: r.evaluation.mode,
            }
          : null,
      details: r.details.slice(0, 650),
      answer: r.answer?.slice(0, 450),
    })),
    matchingConversation: olderTurns.map((t) => ({
      ...t,
      advice: t.advice.slice(0, 650),
    })),
    recentRecommendations: decisions.map(({ proposal, advice, ...d }) => ({
      ...d,
      advice: advice.slice(0, 400),
      linkedRecord:
        proposal && typeof proposal === "object" && !Array.isArray(proposal)
          ? (proposal.goalId ?? proposal.key)
          : undefined,
    })),
    currentPeriod,
    previousPeriod,
  };
}
export async function periodEvidence(
  tx: Prisma.TransactionClient,
  userId: string,
  first: Temporal.PlainDate,
  last: Temporal.PlainDate,
) {
  const recordedOn = { gte: first.toString(), lte: last.toString() };
  const records = await tx.personalRecord.groupBy({
    by: ["kind"],
    where: { userId, recordedOn },
    _sum: { minutes: true },
    _avg: { score: true },
    _count: true,
  });
  const prefs = await tx.userPreferences.findUniqueOrThrow({
    where: { userId },
    select: { timezone: true },
  });
  const time = {
    gte: new Date(first.toZonedDateTime(prefs.timezone).epochMilliseconds),
    lt: new Date(
      last.add({ days: 1 }).toZonedDateTime(prefs.timezone).epochMilliseconds,
    ),
  };
  const [completed, missed, commitments, dailyPlans, recordedCompletions] =
    await Promise.all([
      tx.auditEvent.count({
        where: {
          userId,
          createdAt: time,
          action: { startsWith: "Task completed ·" },
        },
      }),
      tx.auditEvent.count({
        where: {
          userId,
          createdAt: time,
          action: { startsWith: "Task missed ·" },
        },
      }),
      tx.calendarEvent.count({
        where: {
          userId,
          cancelledAt: null,
          startsAt: { lt: time.lt },
          endsAt: { gt: time.gte },
        },
      }),
      tx.planVersion.findMany({
        where: { userId, kind: "Daily", state: "Approved", period: recordedOn },
        select: { snapshot: true },
      }),
      tx.taskStatusEvent.findMany({
        where: {
          task: { userId },
          baseline: false,
          status: "Completed",
          createdAt: time,
        },
        select: { taskId: true },
        distinct: ["taskId"],
      }),
    ]);
  const scheduled = dailyPlans.flatMap((p) => snap(p.snapshot).slots);
  const planned = new Set(scheduled.map((s) => s.id));
  const plannedTaskIds = [...planned];
  const currentCompleted = await tx.task.count({
    where: { userId, id: { in: plannedTaskIds }, status: "Completed" },
  });

  return {
    from: recordedOn.gte,
    through: recordedOn.lte,
    plannedTasks: planned.size,
    plannedMinutes: scheduled.reduce((n, s) => n + s.minutes, 0),
    plannedTasksCurrentlyComplete: currentCompleted,
    plannedWithRecordedCompletionInPeriod: recordedCompletions.filter((s) =>
      planned.has(s.taskId),
    ).length,
    completionEvents: completed,
    missedTaskEvents: missed,
    calendarCommitments: commitments,
    recordedActivity: records.map((r) => ({
      kind: r.kind,
      count: r._count,
      loggedMinutes: r._sum.minutes,
      reportedMeanScore: r._avg.score,
    })),
  };
}

export async function roadmapContext(
  tx: Prisma.TransactionClient,
  userId: string,
  body: { goalId: string; question: string },
  vector: QueryVector,
) {
  const profile = await tx.growthProfile.findUnique({ where: { userId } });
  requireRule(profile?.aiEnabled, "Enable local AI in AI Configuration first.");
  requireRule(
    profile.target && profile.experience && profile.skills,
    "Save your growth profile before requesting a roadmap.",
  );
  const preferences = await tx.userPreferences.findUniqueOrThrow({
    where: { userId },
  });
  requireRule(
    preferences.onboarded,
    "Confirm your daily availability in Settings first.",
  );
  const goal = await tx.goal.findFirst({
    where: {
      id: body.goalId,
      userId,
      state: "Active",
    },
  });
  requireRule(goal, "Choose an active approved goal.");
  const tasks = await tx.task.findMany({
    where: { userId },
    take: 30,
    orderBy: { createdAt: "desc" },
    select: {
      title: true,
      status: true,
      minutes: true,
      goalId: true,
      reviews: { select: { reason: true }, take: 1 },
    },
  });

  const { userId: ownerId, ...selectedGoal } = goal;
  return {
    personalContext: profile.chatSharing
      ? await personalContext(
          tx,
          userId,
          body.question + " roadmap " + goal.title,
          { goalId: goal.id, vector },
        )
      : undefined,
    goal: selectedGoal,
    highLevelObjectives: await tx.goal.findMany({
      where: {
        userId,
        state: "Active",
        level: { in: ["Life", "Yearly", "Long-term", "Short-term"] },
      },
      take: 20,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        level: true,
        title: true,
        description: true,
        purpose: true,
        direction: true,
        conditions: true,
        expectedOutcome: true,
        milestones: true,
        targetYear: true,
        progress: true,
        progressNotes: true,
      },
    }),
    weeklyObjectives:
      goal.level === "Daily"
        ? await tx.goal.findMany({
            where: { userId, level: "Weekly", state: "Active" },
            take: 12,
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              title: true,
              description: true,
              expectedOutcome: true,
              deadline: true,
            },
          })
        : [],
    recordedProgress: await tx.task.findMany({
      where: { userId, goalId: goal.id },
      take: 30,
      orderBy: { createdAt: "desc" },
      select: {
        title: true,
        status: true,
        progress: true,
        verification: true,
      },
    }),
    deadline: goal.deadline,
    skills: profile.skills,
    experience: profile.experience,
    target: profile.target,
    availability: [preferences.availableFrom, preferences.availableTo],
    restMinutes: preferences.breakMinutes,
    recentTasks: tasks,
    question: body.question,
  };
}

export async function eventPreparationContext(
  tx: Prisma.TransactionClient,
  userId: string,
  e: CalendarEvent,
) {
  const goal = e.goalId
    ? await tx.goal.findUnique({
        where: { id: e.goalId },
        select: { title: true, description: true },
      })
    : null;
  const profile = await tx.growthProfile.findUnique({
    where: { userId },
    select: { chatSharing: true },
  });
  return {
    personalContext: profile?.chatSharing
      ? await personalContext(
          tx,
          userId,
          "Prepare for " +
            e.category +
            " " +
            e.title +
            " " +
            localDate(e.startsAt, e.timezone),
          { eventId: e.id, goalId: e.goalId ?? undefined },
        )
      : undefined,
    title: e.title,
    category: e.category,
    when: e.startsAt,
    timezone: e.timezone,
    notes: e.notes,
    preparation: e.preparation,
    location: e.location,
    goal,
  };
}
