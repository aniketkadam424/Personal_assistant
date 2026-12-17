import { disciplineRoutes, endSessions } from "./discipline.js";
import { learningRoutes } from "./assessments.js";
import { memoryRoutes } from "./personal-memory.js";
import express, { type ErrorRequestHandler, type Response } from "express";
import helmet from "helmet";
import { calendarRoutes } from "./calendar.js";
import {
  planningRoutes,
  PlanningError,
  snap,
  write,
  audit,
} from "./planning.js";
import { rateLimit } from "express-rate-limit";
import { timingSafeEqual } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { ZodError } from "zod";
import {
  login,
  setup,
  preferences,
} from "../../packages/contracts/foundation.js";
import { digest, secret, hashPassword, matches } from "./security.js";

const accountFields = {
  id: true,
  displayName: true,
  email: true,
  preferences: {
    select: {
      timezone: true,
      theme: true,
      weekStart: true,
      availableFrom: true,
      availableTo: true,
      sleepFrom: true,
      sleepTo: true,
      breakMinutes: true,
      onboarded: true,
    },
  },
} as const;
const lifetime = 7 * 24 * 3600 * 1000;

export function createApp(
  db: PrismaClient,
  origin: string,
  setupToken: string,
) {
  const app = express();
  const api = express.Router();
  const secure = new URL(origin).protocol === "https:";
  const cookie = {
    httpOnly: true,
    secure,
    sameSite: "strict",
    path: "/",
  } as const;
  app.disable("x-powered-by");
  app.use(
    helmet({
      strictTransportSecurity: secure ? undefined : false,
      contentSecurityPolicy: {
        directives: { "upgrade-insecure-requests": secure ? [] : null },
      },
    }),
  );
  app.use("/api/v1", api);
  api.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  api.use((req, res, next) => {
    if (
      req.get("host") !== new URL(origin).host ||
      (req.method !== "GET" &&
        (req.get("origin") !== origin || !req.is("application/json")))
    ) {
      res
        .status(403)
        .json({ error: "Request origin or content type was rejected." });
      return;
    }
    next();
  });
  api.use("/goals", express.json({ limit: "96kb" }));
  api.use(express.json({ limit: "12kb" }));
  const limit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 15,
    skipSuccessfulRequests: true,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many attempts. Try again in 15 minutes." },
  });
  api.get("/auth/status", async (_req, res) =>
    res.json({ needsSetup: (await db.user.count()) === 0 }),
  );
  async function newSession(
    tx: Prisma.TransactionClient,
    userId: string,
    action: string,
  ) {
    const token = secret();
    await tx.session.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    await tx.session.create({
      data: {
        tokenHash: digest(token),
        userId,
        expiresAt: new Date(Date.now() + lifetime),
      },
    });
    await tx.auditEvent.create({ data: { userId, action } });
    return token;
  }
  function signedIn(res: Response, token: string) {
    res
      .cookie("df_session", token, { ...cookie, maxAge: lifetime })
      .status(204)
      .end();
  }
  api.post("/auth/setup", limit, async (req, res) => {
    const body = setup.parse(req.body);
    if (
      !timingSafeEqual(
        Buffer.from(digest(body.token)),
        Buffer.from(digest(setupToken)),
      )
    ) {
      res
        .status(403)
        .json({ error: "Use the setup link from the running server." });
      return;
    }
    if (await db.user.count()) {
      res.status(409).json({ error: "The owner already exists." });
      return;
    }
    const passwordHash = await hashPassword(body.password);
    const token = await db.$transaction(async (tx) => {
      const owner = await tx.user.create({
        data: {
          email: body.email,
          displayName: body.displayName,
          passwordHash,
          preferences: { create: { timezone: body.timezone } },
        },
      });
      return newSession(tx, owner.id, "Workspace created");
    });
    signedIn(res, token);
  });
  api.post("/auth/login", limit, async (req, res) => {
    const body = login.parse(req.body);
    const user = await db.user.findUnique({ where: { email: body.email } });
    if (!(await matches(body.password, user?.passwordHash)) || !user) {
      res.status(401).json({ error: "Email or password is incorrect." });
      return;
    }
    signedIn(
      res,
      await db.$transaction((tx) => newSession(tx, user.id, "Signed in")),
    );
  });
  api.use(async (req, res, next) => {
    const token = /(?:^|;\s*)df_session=([a-f0-9]{64})(?:;|$)/.exec(
      req.headers.cookie ?? "",
    )?.[1];
    const session =
      token &&
      (await db.session.findUnique({ where: { tokenHash: digest(token) } }));
    if (!session || session.expiresAt <= new Date()) {
      res
        .clearCookie("df_session", cookie)
        .status(401)
        .json({ error: "Sign in to your workspace." });
      return;
    }
    res.locals.owner = session.userId;
    res.locals.session = session.tokenHash;
    next();
  });
  api.get("/auth/me", async (_req, res) => {
    res.json(
      await db.user.findUniqueOrThrow({
        where: { id: res.locals.owner },
        select: accountFields,
      }),
    );
  });
  api.post("/auth/logout", async (_req, res) => {
    await db.$transaction([
      db.session.deleteMany({ where: { tokenHash: res.locals.session } }),
      db.auditEvent.create({
        data: { userId: res.locals.owner, action: "Signed out" },
      }),
    ]);
    res.clearCookie("df_session", cookie).status(204).end();
  });
  api.put("/preferences", async (req, res) => {
    const data = preferences.parse(req.body);
    const userId = res.locals.owner;
    await write(db, userId, async (tx) => {
      const previous = await tx.userPreferences.findUniqueOrThrow({
        where: { userId },
        select: { timezone: true },
      });
      if (previous.timezone !== data.timezone) await endSessions(tx, userId);
      await tx.userPreferences.update({
        where: { userId },
        data: { ...data, onboarded: true },
      });
      await audit(tx, userId, "Preferences saved");
    });
    res.status(204).end();
  });
  api.use(disciplineRoutes(db));
  api.use(learningRoutes(db));
  api.use(memoryRoutes(db));
  api.use(calendarRoutes(db));
  api.use(planningRoutes(db));
  api.get("/dashboard", async (_req, res) => {
    const recent = await db.auditEvent.findMany({
      where: { userId: res.locals.owner },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 5,
      select: { id: true, action: true, createdAt: true },
    });
    const userId = res.locals.owner;
    const p = await db.userPreferences.findUniqueOrThrow({ where: { userId } });
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: p.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const [plan, goalCount, completedGoals, pending] = await Promise.all([
      db.planVersion.findFirst({
        where: { userId, kind: "Daily", period: today, state: "Approved" },
      }),
      db.goal.count({ where: { userId } }),
      db.goal.count({ where: { userId, completed: true } }),
      db.task.count({
        where: { userId, status: { notIn: ["Completed", "Cancelled"] } },
      }),
    ]);
    res.json({
      recent,
      upcomingEvents: await db.calendarEvent.findMany({
        where: { userId, cancelledAt: null, endsAt: { gt: new Date() } },
        orderBy: { startsAt: "asc" },
        take: 5,
        select: {
          id: true,
          title: true,
          startsAt: true,
          allDay: true,
          timezone: true,
        },
      }),
      slots: plan ? snap(plan.snapshot).slots : [],
      goalCount,
      completedGoals,
      pending,
    });
  });
  api.use((_req, res) =>
    res.status(404).json({ error: "Unknown API endpoint." }),
  );
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof PlanningError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({ error: err.issues[0].message });
      return;
    }
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      res.status(409).json({ error: "The owner already exists." });
      return;
    }
    if (err.status === 400 || err.status === 413) {
      res.status(err.status).json({ error: "Invalid request body." });
      return;
    }
    console.error("Request failed", err.name, err.code ?? "");
    res
      .status(500)
      .json({ error: "Unable to complete this request. Please retry." });
  };
  app.use(errors);
  return app;
}
