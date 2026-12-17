import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import EmbeddedPostgres from "embedded-postgres";
import supertest from "supertest";
import { createApp } from "../apps/api/app";
import { database } from "../packages/db/client";
import { preferences } from "../packages/contracts/foundation";

import { defaultAiSettings } from "../packages/contracts/planning";
import { personalContext } from "../apps/api/personal-context";
const liveOllama = process.env.DAYFRAME_OLLAMA_URL ?? "http://127.0.0.1:11434";
const testOllama = "http://127.0.0.1:54394";
process.env.DAYFRAME_OLLAMA_URL = testOllama;
function stubOllama(
  generate: (body: {
    model: string;
    options: { num_ctx: number };
    messages: { content: string }[];
  }) => unknown,
) {
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).startsWith(testOllama + "/api/"));
    if (String(url).endsWith("/tags"))
      return Response.json({ models: [{ name: "qwen3:1.7b" }] });
    if (String(url).endsWith("/show"))
      return Response.json({
        model_info: { architecture: "qwen3" },
        details: { parameter_size: "2B" },
      });
    if (String(url).endsWith("/embed"))
      return Response.json({ embeddings: [[0.1, 0.2, 0.3]] });
    assert.equal(String(url), testOllama + "/api/chat");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.stream, false);
    assert.equal(body.options.num_ctx, 4096);
    try {
      return Response.json({
        message: { content: JSON.stringify(await generate(body)) },
        done: true,
      });
    } catch (e) {
      console.error("Ollama fixture validation failed", e);
      throw e;
    }
  };
}
const origin = "http://127.0.0.1:4310";
const token = randomBytes(32).toString("hex");
const password = randomBytes(20).toString("hex");
const credentials = { email: "owner@example.test", password };
const defaults = {
  theme: "system",
  weekStart: 1,
  timezone: "Asia/Kolkata",
  availableFrom: "09:00",
  availableTo: "17:00",
  sleepFrom: "23:00",
  sleepTo: "07:00",
  breakMinutes: 15,
};
const dir = await mkdtemp(path.join(tmpdir(), "dayframe-test-"));
const pg = new EmbeddedPostgres({
  databaseDir: path.join(dir, "pg"),
  port: 54392,
  user: "tester",
  password,
  authMethod: "scram-sha-256",
  postgresFlags: ["-h", "127.0.0.1", "-c", "unix_socket_directories="],
  onLog: (msg: string) => {
    if (/FATAL|PANIC/.test(msg)) console.error(msg);
  },
});
const url = "postgresql://tester:" + password + "@127.0.0.1:54392/postgres";
const db = database(url);
const app = createApp(db, origin, token);
const api = supertest(app);
const headers = { Host: "127.0.0.1:4310", Origin: origin };
let cookie: string;
before(async () => {
  process.umask(0o077);
  await pg.initialise();
  await pg.start();
  execFileSync("node_modules/.bin/prisma", ["migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
  });
});
after(async () => {
  await db.$disconnect();
  await pg.stop();
  await rm(dir, { recursive: true, force: true });
});

test("goal migration preserves legacy identity, hierarchy, completion and unknown dates", async () => {
  await pg.createDatabase("legacy_goals");
  const client = pg.getPgClient("legacy_goals", "127.0.0.1");
  await client.connect();
  try {
    for (const name of ["202612160001_foundation", "202612170001_planning"])
      await client.query(
        await readFile(
          "packages/db/migrations/" + name + "/migration.sql",
          "utf8",
        ),
      );
    const uid = (
      await client.query(
        `INSERT INTO "User"(id,email,"displayName","passwordHash") VALUES(gen_random_uuid(),'legacy@example.test','Legacy','unused') RETURNING id`,
      )
    ).rows[0].id;
    const parent = (
      await client.query(
        `INSERT INTO "Goal"(id,"userId",title,level) VALUES(gen_random_uuid(),$1,'Original','Long-term') RETURNING id`,
        [uid],
      )
    ).rows[0].id;
    const child = (
      await client.query(
        `INSERT INTO "Goal"(id,"userId",title,level,"parentId",completed) VALUES(gen_random_uuid(),$1,'Milestone','Monthly',$2,true) RETURNING id`,
        [uid, parent],
      )
    ).rows[0].id;
    await client.query(
      await readFile(
        "packages/db/migrations/202612170002_goal_settings/migration.sql",
        "utf8",
      ),
    );
    const row = (
      await client.query(`SELECT * FROM "Goal" WHERE id=$1`, [child])
    ).rows[0];
    assert.equal(row.parentId, parent);
    assert.equal(row.state, "Completed");
    assert.equal(row.description, "");
    assert.equal(row.completedAt, null);
    assert.equal(
      (
        await client.query(
          `SELECT * FROM "GoalEvent" WHERE action='Migration baseline'`,
        )
      ).rowCount,
      2,
    );
  } finally {
    await client.end();
  }
});
test("anonymous requests and foreign origins cannot access private data or claim ownership", async () => {
  await api.get("/api/v1/dashboard").set(headers).expect(401);
  await api
    .post("/api/v1/auth/setup")
    .set({ ...headers, Origin: "http://other.test" })
    .send({})
    .expect(403);
  await api.get("/api/v1/auth/status").set("Host", "other.test").expect(403);
  await api
    .post("/api/v1/auth/setup")
    .set(headers)
    .send({
      ...credentials,
      displayName: "Owner",
      timezone: "UTC",
      token: "0".repeat(64),
    })
    .expect(403);
});
test("concurrent first-run requests can create exactly one owner", async () => {
  const payload = {
    ...credentials,
    token,
    displayName: "Owner",
    timezone: "Asia/Kolkata",
  };
  const replies = await Promise.all(
    [1, 2].map(() => api.post("/api/v1/auth/setup").set(headers).send(payload)),
  );
  assert.deepEqual(replies.map((r) => r.status).sort(), [204, 409]);
  const header = replies.find((r) => r.status === 204)!.get("Set-Cookie")![0];
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Strict/);
  cookie = header.split(";")[0];
  assert.equal(await db.user.count(), 1);
  assert.notEqual((await db.user.findFirstOrThrow()).passwordHash, password);
  assert.equal(
    (await api.get("/api/v1/auth/status").set(headers)).body.needsSetup,
    false,
  );
});
test("preferences are validated, owned by the current session and saved with history", async () => {
  const route = "/api/v1/preferences";
  const auth = { ...headers, Cookie: cookie };
  await api
    .put(route)
    .set(auth)
    .send({ ...defaults, timezone: "unknown" })
    .expect(400);
  await api
    .put(route)
    .set(auth)
    .send({ ...defaults, userId: "someone else" })
    .expect(400);
  await api
    .put(route)
    .set(auth)
    .send({ ...defaults, availableTo: "23:15" })
    .expect(400);
  assert.equal(
    preferences.safeParse({
      ...defaults,
      availableFrom: "22:00",
      availableTo: "02:00",
      sleepFrom: "03:00",
      sleepTo: "10:00",
    }).success,
    true,
  );
  await api
    .put(route)
    .set(auth)
    .send({ ...defaults, theme: "dark" })
    .expect(204);
  const { body } = await api.get("/api/v1/auth/me").set(auth).expect(200);
  assert.equal(body.preferences.theme, "dark");
  assert.equal(body.preferences.onboarded, true);
  assert.equal(body.passwordHash, undefined);
  assert.equal(
    (await api.get("/api/v1/dashboard").set(auth)).body.recent[0].action,
    "Preferences saved",
  );
});
test("owner plans from goals through reviewed monthly, weekly and daily revisions", async () => {
  const auth = { ...headers, Cookie: cookie };
  async function post(route: string, body: object, status: number) {
    return (
      await api
        .post("/api/v1" + route)
        .set(auth)
        .send(body)
        .expect(status)
    ).body;
  }
  await api.get("/api/v1/planning").set(headers).expect(401);
  const detail = {
    description: "Practice component design on a portfolio",
    expectedOutcome: "A working page",
  };
  const life = await post(
    "/goals",
    {
      ...detail,
      title: "Career",
      level: "Life",
      purpose: "Employment",
      direction: "Software engineering",
      deadline: null,
    },
    201,
  );
  const yearly = await post(
    "/goals",
    {
      ...detail,
      title: "Job ready",
      level: "Yearly",
      deadline: null,
      targetYear: 2090,
      milestones: "Build portfolio",
      progressNotes: "Review demos",
    },
    201,
  );
  const daily = await post(
    "/goals",
    {
      ...detail,
      title: "Practice hooks",
      level: "Daily",
      deadline: "2090-01-16",
      estimatedMinutes: 45,
    },
    201,
  );
  await post(
    "/goals",
    {
      ...detail,
      title: "Without estimate",
      level: "Daily",
      deadline: "2090-01-16",
    },
    400,
  );
  await post(
    "/goals",
    {
      ...detail,
      title: "Without description",
      description: "  ",
      level: "Weekly",
      deadline: "2090-01-16",
    },
    400,
  );
  const change = {
    ...detail,
    title: "Practice state hooks",
    description: "Explain state updates with a counter",
    deadline: "2090-01-16",
    estimatedMinutes: 50,
    revision: 1,
  };
  await api
    .patch("/api/v1/goals/" + daily.id)
    .set(auth)
    .send(change)
    .expect(204);
  await api
    .patch("/api/v1/goals/" + daily.id)
    .set(auth)
    .send(change)
    .expect(409);
  for (const [i, state] of [
    "Archived",
    "Active",
    "Cancelled",
    "Active",
    "Completed",
    "Active",
  ].entries())
    await api
      .patch("/api/v1/goals/" + daily.id)
      .set(auth)
      .send({ state, revision: i + 2 })
      .expect(204);
  const history = (
    await api.get("/api/v1/goal-history").set(auth)
  ).body.events.filter((e: { goalId: string }) => e.goalId === daily.id);
  assert.equal(
    history.find((e: { action: string }) => e.action === "Created").snapshot
      .description,
    detail.description,
  );
  assert.ok(
    history.find((e: { action: string }) => e.action === "Completed").snapshot
      .completedAt,
  );
  const long = await post(
    "/goals",
    {
      ...detail,
      title: "Learn to build interfaces",
      level: "Long-term",
      parentId: null,
      deadline: null,
    },
    201,
  );
  await post(
    "/goals",
    {
      ...detail,
      title: "Wrong hierarchy",
      level: "Weekly",
      parentId: long.id,
      deadline: "2090-01-31",
    },
    409,
  );
  const month = await post(
    "/goals",
    {
      ...detail,
      title: "Learn React",
      level: "Monthly",
      parentId: long.id,
      deadline: null,
    },
    201,
  );
  const week = await post(
    "/goals",
    {
      ...detail,
      title: "Understand components",
      level: "Weekly",
      parentId: month.id,
      deadline: "2090-01-31",
    },
    201,
  );
  const input = {
    title: "Explain props",
    description: "",
    category: "Learning",
    priority: "High",
    minutes: 30,
    deadline: null,
    goalId: week.id,
    fixedDate: null,
    fixedTime: null,
    dependencies: [],
    verification: true,
  };
  const first = await post("/tasks", input, 201);
  const second = await post(
    "/tasks",
    { ...input, title: "Compose components", dependencies: [first.id] },
    201,
  );
  await api
    .put("/api/v1/tasks/" + first.id)
    .set(auth)
    .send({ ...input, dependencies: [second.id] })
    .expect(409);
  await post(
    "/tasks/" + second.id + "/status",
    { status: "Completed", progress: 100 },
    409,
  );
  const date = "2090-01-09",
    selection = [first.id, second.id];
  const propose = (kind: string, taskIds = selection, status = 201) =>
    post(
      "/plans",
      { kind, date, taskIds, reason: "Prepare for a project" },
      status,
    );
  const decide = (id: string, action = "approve", status = 200) =>
    post("/plans/" + id + "/" + action, {}, status);
  await propose("Daily", selection, 409);
  const m = await propose("Monthly");
  await decide(m.id);
  const w = await propose("Weekly");
  await decide(w.id);
  const day = await propose("Daily");
  assert.equal(day.parentIds[0], w.id);
  assert.equal(day.snapshot.slots[1].id, second.id);
  const competing = await propose("Daily", [first.id]);
  await decide(day.id);
  await decide(competing.id, "approve", 409);
  assert.equal((await propose("Daily")).state, "Approved");
  const reduced = await propose("Daily", [first.id]);
  await decide(reduced.id);
  const restored = await decide(day.id, "restore");
  assert.equal(restored.restoredFrom, day.id);
  await decide(restored.id);
  const draft = await propose("Daily", [first.id]);
  await decide(draft.id, "reject");
  await decide(draft.id, "approve", 409);
  const blocked = await propose("Daily", [second.id]);
  assert.equal(blocked.snapshot.issues.length, 1);
  await decide(blocked.id, "approve", 409);
  await post(
    "/tasks/" + first.id + "/status",
    { status: "Missed", progress: 10 },
    204,
  );
  await post(
    "/tasks/" + first.id + "/status",
    { status: "Not started", progress: 0 },
    409,
  );
  await post(
    "/tasks/" + first.id + "/review",
    {
      reason: "Time estimate",
      explanation: "Needed more practice",
      minutes: 45,
    },
    204,
  );
  const state = (await api.get("/api/v1/planning").set(auth)).body;
  assert.equal(
    state.tasks.find((t: { id: string }) => t.id === first.id).reviews.length,
    1,
  );
  assert.equal(
    state.tasks.find((t: { id: string }) => t.id === first.id).minutes,
    45,
  );
  assert.ok(state.versions.length >= 8);
  const originalFetch = globalThis.fetch;
  try {
    let calls = 0;
    stubOllama((body) => {
      calls++;
      const context = JSON.parse(body.messages[1].content);
      assert.equal(
        context.goal.description,
        context.goal.id === daily.id ? change.description : detail.description,
      );
      assert.ok(
        context.highLevelObjectives.some(
          (g: { id: string; description: string }) =>
            g.id === life.id && g.description === detail.description,
        ),
      );
      assert.ok(
        context.highLevelObjectives.some(
          (g: { id: string }) => g.id === yearly.id,
        ),
      );
      return {
        advice: "Practice one small example.",
        alignment: "Connect the counter to the portfolio.",
        prioritySuggestion: "Practice first.",
        progressEvidence: "Demonstrate a state update.",
        assessmentPrompt: "Explain batching.",
        monthlyDescription: "Develop a portfolio page.",
        weeklyDescription: "Use accessible page markup.",
        monthly: "Build a page",
        weekly: "Write markup",
        tasks: [{ title: "Draft the page", minutes: 30 }],
      };
    });
    const profile = {
      skills: "HTML",
      experience: "Student",
      target: "Build a portfolio",
      retentionDays: 30,
      aiEnabled: false,
    };
    await api.put("/api/v1/growth-profile").set(auth).send(profile).expect(204);
    const ask = { goalId: daily.id, question: "Plan the first week." };
    await post("/assistant/roadmaps", ask, 409);
    assert.equal(calls, 0);
    await api
      .put("/api/v1/growth-profile")
      .set(auth)
      .send({ ...profile, aiEnabled: true })
      .expect(204);
    const response = await post("/assistant/roadmaps", ask, 201);
    assert.equal(calls, 1);
    const before = await db.task.count();
    await post("/assistant/roadmaps/" + response.id + "/approve", {}, 204);
    await post("/assistant/roadmaps/" + response.id + "/approve", {}, 409);
    assert.equal(await db.task.count(), before + 1);
    assert.equal(
      (await db.task.findFirstOrThrow({ where: { title: "Draft the page" } }))
        .goalId,
      daily.id,
    );
    assert.equal(
      (await db.goal.findUniqueOrThrow({ where: { id: life.id } })).revision,
      1,
    );
    const roadmap = await post(
      "/assistant/roadmaps",
      { ...ask, goalId: long.id },
      201,
    );
    await post("/assistant/roadmaps/" + roadmap.id + "/approve", {}, 204);
    const milestone = await db.goal.findFirstOrThrow({
      where: { parentId: long.id, title: "Build a page" },
    });
    assert.equal(milestone.description, "Develop a portfolio page.");
    assert.equal(
      (await db.goal.findFirstOrThrow({ where: { parentId: milestone.id } }))
        .title,
      "Write markup",
    );
    const timeline = (await api.get("/api/v1/goal-history").set(auth)).body;
    assert.ok(
      timeline.reviews.some(
        (r: { goalId: string; state: string }) =>
          r.goalId === daily.id && r.state === "Accepted",
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("calendar protects commitments, deadlines, travel and recurring routines", async () => {
  const auth = { ...headers, Cookie: cookie };
  const post = async (path: string, data: object, status = 200) =>
    (
      await api
        .post("/api/v1" + path)
        .set(auth)
        .send(data)
        .expect(status)
    ).body;
  const get = async (path: string) =>
    (
      await api
        .get("/api/v1" + path)
        .set(auth)
        .expect(200)
    ).body;
  const date = "2092-02-05",
    goal = await post(
      "/goals",
      {
        level: "Weekly",
        title: "Portfolio review",
        description: "Prepare the presentation",
        expectedOutcome: "Ready to present",
        deadline: "2092-02-20",
      },
      201,
    );
  const task = await post(
    "/tasks",
    {
      title: "Study for review",
      description: "",
      category: "Learning",
      priority: "Normal",
      minutes: 45,
      deadline: null,
      goalId: goal.id,
      fixedDate: null,
      fixedTime: null,
      dependencies: [],
      verification: false,
    },
    201,
  );
  const propose = (kind: string) =>
    post(
      "/plans",
      { kind, date, taskIds: [task.id], reason: "Schedule study" },
      201,
    );
  for (const kind of ["Monthly", "Weekly", "Daily"]) {
    const p = await propose(kind);
    await post("/plans/" + p.id + "/approve", {});
  }
  const event = {
    title: "Portfolio interview",
    category: "Interview",
    location: "Office",
    notes: "Present the prototype",
    importance: "High",
    fixed: true,
    allDay: false,
    timezone: "Asia/Kolkata",
    startDate: date,
    endDate: date,
    startTime: "09:00",
    endTime: "10:00",
    goalId: goal.id,
    preparation: "Practice project explanation",
    prepMinutes: 15,
    travelBefore: 15,
    travelAfter: 20,
    reminderMinutes: 10,
  };
  const repeat = { frequency: "Once", until: null },
    create = { event, repeat, requestId: randomUUID() };
  await api
    .get("/api/v1/calendar?from=2092-02-01&until=2092-03-01")
    .set(headers)
    .expect(401);
  const meeting = await post("/events", create, 201);
  await post("/events", create, 201);
  const detail = await get("/events/" + meeting.id);
  assert.equal(detail.reservedFrom, "2092-02-05T03:00:00.000Z");
  const active = await db.planVersion.findFirstOrThrow({
    where: { period: date, kind: "Daily", state: "Approved" },
  });
  assert.equal(
    (active.snapshot as unknown as { slots: { start: string }[] }).slots[0]
      .start,
    "2092-02-05T04:50:00.000Z",
  );
  assert.ok(
    detail.conflicts.some(
      (c: { plan?: { kind: string } }) => c.plan?.kind === "Weekly",
    ),
  );
  const approval = {
    revision: 1,
    goalId: goal.id,
    tasks: detail.ideas.tasks,
    packing: [],
  };
  await post("/events/" + meeting.id + "/prepare", approval);
  assert.equal(
    (await post("/events/" + meeting.id + "/prepare", approval)).created,
    0,
  );
  assert.equal(
    await db.task.count({ where: { sourceEventId: meeting.id } }),
    detail.ideas.tasks.length,
  );
  const trip = await post(
    "/events",
    {
      event: {
        ...event,
        title: "Camping trip",
        category: "Camping",
        allDay: true,
        endDate: "2092-02-08",
        prepMinutes: 0,
        travelBefore: 0,
        travelAfter: 0,
      },
      repeat,
      requestId: randomUUID(),
    },
    201,
  );
  const camping = await get("/events/" + trip.id);
  assert.ok(camping.packing.length >= 4);
  await api
    .patch("/api/v1/events/" + trip.id + "/packing/" + camping.packing[0].id)
    .set(auth)
    .send({ packed: true })
    .expect(204);
  assert.ok(
    (await get("/events/" + trip.id)).packing.some(
      (p: { packed: boolean }) => p.packed,
    ),
  );
  const moved = await propose("Monthly");
  assert.ok(moved.snapshot.slots[0].date > "2092-02-08");
  assert.equal(moved.state, "Draft");
  const blocked = await propose("Daily");
  assert.ok(blocked.snapshot.issues.length);
  await post("/plans/" + blocked.id + "/approve", {}, 409);
  const routine = await post(
    "/events",
    {
      event: { ...event, title: "Gym", category: "Gym" },
      repeat: { frequency: "Weekly", until: "2092-02-20" },
      requestId: randomUUID(),
    },
    201,
  );
  assert.equal(routine.count, 3);
  await api
    .put("/api/v1/events/" + routine.id)
    .set(auth)
    .send({ revision: 1, event: { ...event, title: "Earlier gym" } })
    .expect(204);
  await api
    .put("/api/v1/events/" + routine.id)
    .set(auth)
    .send({ revision: 1, event })
    .expect(409);
  assert.equal(
    await db.calendarEvent.count({
      where: {
        seriesId: (await get("/events/" + routine.id)).seriesId,
        title: "Gym",
      },
    }),
    2,
  );
  await post(
    "/events/" + routine.id + "/cancel",
    { revision: 2, future: true },
    204,
  );
  const past = await post(
    "/events",
    {
      event: {
        ...event,
        startDate: "2020-01-01",
        endDate: "2020-01-01",
        reminderMinutes: 0,
      },
      repeat,
      requestId: randomUUID(),
    },
    201,
  );
  assert.ok(
    (await get("/reminders")).some((r: { id: string }) => r.id === past.id),
  );
  await post("/events/" + past.id + "/dismiss", {}, 204);
  assert.ok(
    !(await get("/reminders")).some((r: { id: string }) => r.id === past.id),
  );
  const real = globalThis.fetch;
  try {
    await db.growthProfile.update({
      where: { userId: goal.userId },
      data: { aiEnabled: true },
    });
    stubOllama((body) => {
      const context = JSON.parse(body.messages[1].content);
      assert.equal(context.title, event.title);
      assert.equal(context.goal.title, goal.title);
      return {
        tasks: [{ title: "Explain the prototype design", minutes: 20 }],
        packing: [],
        rationale: "Prepare for the walkthrough.",
      };
    });
    const before = await db.task.count();
    await post("/events/" + meeting.id + "/ai-preparation", { revision: 1 });
    assert.equal(
      (await get("/events/" + meeting.id)).ideaSource,
      "AI suggestions",
    );
    assert.equal(await db.task.count(), before);
    assert.ok(
      (await get("/planning")).consultations.every(
        (r: { purpose: string }) => r.purpose === "Roadmap",
      ),
    );
  } finally {
    globalThis.fetch = real;
  }
});
test("owner chat retrieves workspace evidence, keeps history and respects local AI consent", async () => {
  const auth = { ...headers, Cookie: cookie };
  const endpoint = "/api/v1/assistant/chat";
  const send = (message: string, requestId = randomUUID()) =>
    api.post(endpoint).set(auth).send({ message, requestId });
  const settings = {
    ...defaultAiSettings,
    aiEnabled: true,
    chatSharing: true,
    retentionDays: 1,
  };
  const save = (values: typeof settings) =>
    api.put("/api/v1/assistant/settings").set(auth).send(values).expect(204);
  const { id: userId } = await db.user.findFirstOrThrow();
  const real = globalThis.fetch;
  try {
    let calls = 0;
    const message = "Plan around my portfolio interview on 2092-02-05.";
    const id = randomUUID();
    const fullContext = await db.$transaction((tx) =>
      personalContext(tx, userId, message),
    );
    stubOllama((body) => {
      calls++;
      const wire = JSON.parse(body.messages[1].content);
      assert.doesNotMatch(
        body.messages[1].content,
        /owner@example.test|passwordHash|tokenHash/,
      );
      const context = wire.question === message ? fullContext : wire;
      if (wire.question === message) {
        assert.ok(
          wire.calendarEvents.some(
            (e: { title: string }) => e.title === "Portfolio interview",
          ),
        );
        assert.equal(context.calendarWindow.from, "2092-02-05");
        assert.equal(context.growthProfile.target, "Build a portfolio");
        assert.ok(
          context.calendarEvents.some(
            (e: { title: string }) => e.title === "Portfolio interview",
          ),
        );
        assert.ok(
          context.approvedGoals.some(
            (g: { level: string }) => g.level === "Weekly",
          ),
        );
        assert.ok(
          context.approvedGoals.some(
            (g: { level: string }) => g.level === "Daily",
          ),
        );
        assert.ok(
          context.tasks.some(
            (t: { title: string }) => t.title === "Study for review",
          ),
        );
        assert.ok(
          context.approvedPlans.some(
            (p: { kind: string }) => p.kind === "Daily",
          ),
        );
        assert.ok(context.recentMissedTaskReviews.length);
        assert.ok(context.recentGoalHistory.length);
        assert.ok(context.recentTaskActivity.length);
        assert.ok(context.taskStatusTotals.length);
      } else {
        assert.equal(context.recentConversation.at(-1).question, message);
        assert.equal(
          context.recentConversation.at(-1).answer,
          "Practice explaining the prototype.",
        );
      }
      return { answer: "Practice explaining the prototype." };
    });
    await api.get(endpoint).set(headers).expect(401);
    await api
      .post(endpoint)
      .set({ ...auth, Origin: "http://other.test" })
      .send({ message, requestId: id })
      .expect(403);
    await send(message, id).expect(409); // Older roadmap consent has a narrower scope.
    assert.equal(calls, 0);
    await save(settings);
    const first = (await send(message, id).expect(201)).body;
    assert.equal(first.state, "Answered");
    assert.equal(
      (await send(message, id).expect(200)).body.advice,
      first.advice,
    );
    await send("Different content", id).expect(409);
    assert.equal(calls, 1);
    await send("How would I practice that?").expect(201);
    assert.equal(calls, 2);
    stubOllama(() => ({}));
    await send("Please elaborate.").expect(502);
    const history = (await api.get(endpoint).set(auth).expect(200)).body;
    assert.deepEqual(
      history.turns.map((t: { state: string }) => t.state),
      ["Answered", "Answered", "Failed"],
    );
    await save({ ...settings, chatSharing: false });
    await send("What next?").expect(409);
    await api
      .delete("/api/v1/assistant/roadmaps/" + id)
      .set(auth)
      .send({})
      .expect(409);
    await db.consultation.update({
      where: { id },
      data: { createdAt: new Date(0) },
    });
    await api.get("/api/v1/planning").set(auth).expect(200);
    const older = (
      await api
        .get(endpoint + "?before=" + history.turns[1].id)
        .set(auth)
        .expect(200)
    ).body;
    assert.equal(older.turns[0].advice, first.advice);
    const profile = await db.growthProfile.findUniqueOrThrow({
      where: { userId },
    });
    assert.equal(profile.skills, "HTML");
    await api
      .put("/api/v1/growth-profile/details")
      .set(auth)
      .send({ skills: "SQL", target: "Study", experience: "Student" })
      .expect(204);
    assert.equal(
      (await db.growthProfile.findUniqueOrThrow({ where: { userId } }))
        .retentionDays,
      1,
    );
  } finally {
    globalThis.fetch = real;
  }
});

test("central memory, cross-module evidence and assistant approvals use owner records", async () => {
  const auth = { ...headers, Cookie: cookie };
  const path = "/api/v1";
  const call = (route: string, body: unknown) =>
    api
      .post(path + route)
      .set(auth)
      .send(body as object);
  const real = globalThis.fetch;
  try {
    const { id: userId } = await db.user.findFirstOrThrow();
    const task = await db.task.findFirstOrThrow({
      where: { title: "Study for review" },
    });
    const event = await db.calendarEvent.findFirstOrThrow({
      where: { title: "Portfolio interview" },
    });
    const settings = {
      ...defaultAiSettings,
      aiEnabled: true,
      chatSharing: true,
    };
    await api
      .put(path + "/assistant/settings")
      .set(auth)
      .send(settings)
      .expect(204);
    const record = {
      kind: "Assessment",
      title: "Array sorting",
      details: "Practice before the interview",
      answer: "Explain the stable ordering",
      score: 62,
      recordedOn: "2092-02-05",
      minutes: null,
      goalId: task.goalId,
      taskId: task.id,
      eventId: event.id,
      turnId: null,
    };
    await api
      .get(path + "/memory")
      .set(headers)
      .expect(401);
    await call("/memory", {
      record: { ...record, taskId: randomUUID() },
    }).expect(409);
    const saved = (await call("/memory", { record }).expect(201)).body;
    await api
      .put(path + "/memory/" + saved.id)
      .set(auth)
      .send({ record: { ...record, score: 84 }, revision: 1 })
      .expect(200);
    await api
      .put(path + "/memory/" + saved.id)
      .set(auth)
      .send({ record, revision: 1 })
      .expect(409);
    await call("/memory", {
      record: {
        ...record,
        kind: "Study",
        title: "Review sorting",
        score: null,
        answer: null,
        minutes: 35,
      },
    }).expect(201);
    const perf = (
      await api
        .get(path + "/performance-period?from=2092-02-05&through=2092-02-05")
        .set(auth)
        .expect(200)
    ).body;
    assert.equal(
      perf.recordedActivity.find((r: { kind: string }) => r.kind === "Study")
        .loggedMinutes,
      35,
    );
    assert.ok(perf.plannedTasks >= 1);
    const action = {
      kind: "Calendar event",
      category: "Personal",
      title: "Practice sorting",
      date: "2092-03-20",
      start: "11:15",
      end: "11:45",
    };
    let mode = "event",
      sawMemory = false;
    stubOllama((body) => {
      const ctx = JSON.parse(body.messages[1].content);
      const evidence = ctx.personalContext ?? ctx;
      const entry = evidence.personalRecords.find(
        (r: { id: string }) => r.id === saved.id,
      );
      if (mode === "forgotten") assert.equal(entry, undefined);
      else {
        assert.equal(entry.score, 84);
        assert.equal(entry.eventId, event.id);
        sawMemory = true;
      }
      let reply: unknown = {
        answer: "Review your recorded assessment.",
        summary: "Practice stable sorting before the interview.",
        action:
          mode === "plan"
            ? {
                kind: "Daily plan",
                date: "2092-02-05",
                taskIds: [task.id],
                reason: "Review sorting",
              }
            : mode === "event"
              ? action
              : undefined,
      };
      if (mode === "preparation")
        reply = {
          rationale: "Review stable sorting.",
          tasks: [{ title: "Explain a stable sort", minutes: 20 }],
          packing: [],
        };
      if (mode === "roadmap")
        reply = {
          advice: "Review sorting.",
          alignment: "Interview goal",
          prioritySuggestion: "Study",
          progressEvidence: "Explain an example",
          assessmentPrompt: "What makes a sort stable?",
          tasks: [{ title: "Practice stable sort", minutes: 20 }],
        };
      return reply;
    });
    const message = (question: string) =>
      call("/assistant/chat", { requestId: randomUUID(), message: question });
    const turn = (
      await message("Schedule interview study on 2092-02-05.").expect(201)
    ).body;
    assert.ok(sawMemory);
    assert.equal(turn.proposal.state, "Pending");
    assert.equal(
      await db.calendarEvent.count({ where: { title: action.title } }),
      0,
    );
    await call("/assistant/chat/" + turn.id + "/decision", {
      approve: true,
    }).expect(200);
    await call("/assistant/chat/" + turn.id + "/decision", {
      approve: true,
    }).expect(200);
    assert.equal(
      await db.calendarEvent.count({ where: { title: action.title } }),
      1,
    );
    await call("/assistant/chat/" + turn.id + "/decision", {
      approve: false,
    }).expect(409);
    const summary = {
      ...record,
      kind: "Conversation summary",
      title: "Sorting practice",
      details: turn.proposal.summary,
      score: null,
      answer: null,
      turnId: turn.id,
    };
    await call("/memory", { record: summary }).expect(201);
    mode = "preparation";
    await call("/events/" + event.id + "/ai-preparation", {
      revision: event.revision,
    }).expect(200);
    mode = "roadmap";
    await call("/assistant/roadmaps", {
      goalId: task.goalId,
      question: "Help me prepare for my interview.",
    }).expect(201);
    mode = "plan";
    const planTurn = (
      await message(
        "Change my daily plan for 2092-02-05 and study for review.",
      ).expect(201)
    ).body;
    await call("/assistant/chat/" + planTurn.id + "/decision", {
      approve: true,
    }).expect(200);
    const changed = await db.consultation.findUniqueOrThrow({
      where: { id: planTurn.id },
    });
    const planId = (changed.proposal as { resultId: string }).resultId;
    assert.ok(
      await db.planVersion.findFirst({
        where: { userId, id: planId, kind: "Daily" },
      }),
    );
    await api
      .delete(path + "/memory/" + saved.id)
      .set(auth)
      .send({ revision: 2 })
      .expect(204);
    await api
      .delete(path + "/assistant/chat/" + turn.id)
      .set(auth)
      .send({})
      .expect(204);
    assert.equal(
      await db.personalRecord.count({ where: { turnId: turn.id } }),
      0,
    );
    mode = "forgotten";
    await message("Review my interview study history.").expect(201);
    await api
      .get(path + "/personal-data/export")
      .set(headers)
      .expect(401);
    const exported = (
      await api
        .get(path + "/personal-data/export")
        .set(auth)
        .expect(200)
    ).body;
    assert.doesNotMatch(JSON.stringify(exported), /passwordHash|tokenHash/);
    assert.ok(
      exported.personalRecords.some(
        (r: { title: string }) => r.title === "Review sorting",
      ),
    );
    assert.ok(
      !exported.consultations.some((c: { id: string }) => c.id === turn.id),
    );
    // Model scores and owner-entered results cannot satisfy the coding verification rule.
    const rule = {
      ...record,
      kind: "Restriction",
      title: "Evening entertainment",
      score: null,
      answer: null,
      turnId: null,
    };
    await call("/memory", {
      record: rule,
      policy: {
        minTaskPercent: 0,
        minStudyMinutes: 0,
        requireVerified: true,
        maxDistractionMinutes: null,
      },
    }).expect(201);
    const eligibility = async () =>
      (
        await api
          .get(path + "/discipline/eligibility")
          .set(auth)
          .expect(200)
      ).body;
    assert.equal((await eligibility()).rules[0].eligible, false);
    stubOllama((body) =>
      body.messages[0].content.startsWith("Evaluate")
        ? {
            score: 100,
            feedback: "Clear answer",
            followup: "What about duplicates?",
          }
        : {
            question: "What is a stable sort?",
            rubric: "Explain the relative order of equal keys.",
          },
    );
    const question = (
      await call("/assessments/questions", {
        mode: "Technical interview",
        topic: "Sorting",
      }).expect(201)
    ).body;
    const graded = (
      await call("/assessments/" + question.id + "/answer", {
        response: "Preserve the original order for equal keys",
        revision: question.revision,
      }).expect(200)
    ).body;
    assert.equal(graded.score, 100);
    assert.equal(graded.verifiedAt, null);
    await call("/assessments/questions", {
      mode: "Technical interview",
      topic: "Duplicates",
      priorId: graded.id,
    }).expect(201);
    assert.equal((await eligibility()).rules[0].eligible, false);
    const wrong = (
      await call("/assessments/practical", { source: "return 0;" }).expect(201)
    ).body;
    assert.equal(wrong.verifiedAt, null);
    const practical = (
      await call("/assessments/practical", {
        source: "return values.reduce((sum, n) => sum + Math.max(0,n), 0);",
      }).expect(201)
    ).body;
    assert.ok(practical.verifiedAt);
    assert.equal((await eligibility()).rules[0].eligible, true);
    const { records } = (
      await api
        .get(path + "/memory?kinds=Practical%20assessment")
        .set(auth)
        .expect(200)
    ).body;
    assert.ok(records.some((row: { id: string }) => row.id === practical.id));
    const status = (
      await api
        .get(path + "/assistant/status")
        .set(auth)
        .expect(200)
    ).body;
    if (status.memory.available) {
      await call("/assistant/memory-index", {}).expect(200);
      assert.ok(
        (await api.get(path + "/assistant/status").set(auth)).body.memory
          .indexed > 0,
      );
    }
    globalThis.fetch = async () => {
      throw new TypeError("connection refused");
    };
    const offline = (
      await api
        .get(path + "/assistant/status")
        .set(auth)
        .expect(200)
    ).body;
    assert.equal(offline.connected, false);
    assert.match(offline.message, /offline/);
    await message("What should I study today?").expect(503);
    await api
      .get(path + "/assistant/chat")
      .set(auth)
      .expect(200);
    await api
      .delete(path + "/personal-data")
      .set(auth)
      .send({ confirmation: "no" })
      .expect(400);
    await api
      .delete(path + "/personal-data")
      .set(auth)
      .send({ confirmation: "Erase my personal records" })
      .expect(204);
    assert.equal(await db.goal.count(), 0);
    assert.equal(await db.taskStatusEvent.count(), 0);
    assert.equal(await db.personalRecord.count(), 0);
    assert.equal(
      await db.consultation.count({ where: { question: { not: "" } } }),
      0,
    );
    await api
      .get(path + "/auth/me")
      .set(auth)
      .expect(200);
  } finally {
    globalThis.fetch = real;
  }
});

test("discipline checks assigned work, reviewed learning, logged study and expiring owner access", async () => {
  const auth = { ...headers, Cookie: cookie },
    base = "/api/v1";
  const get = (p: string) => api.get(base + p).set(auth);
  const post = (p: string, b: object) =>
    api
      .post(base + p)
      .set(auth)
      .send(b);
  const put = (p: string, b: object) =>
    api
      .put(base + p)
      .set(auth)
      .send(b);
  const state = async () =>
    (await get("/discipline/eligibility").expect(200)).body;
  const initial = await state(),
    date = initial.actual.date,
    user = await db.user.findFirstOrThrow();
  const record = {
    kind: "Restriction",
    title: "Study videos",
    details: "",
    recordedOn: date,
    minutes: null,
    score: null,
    answer: null,
    goalId: null,
    taskId: null,
    eventId: null,
    turnId: null,
  };
  const policy = {
    minTaskPercent: 100,
    minStudyMinutes: 0,
    requireVerified: false,
    maxDistractionMinutes: 0,
    useGlobalStudy: true,
    accessMinutes: 3,
    enabled: true,
    hostname: "lessons.example.org",
  };
  const { body: rule } = await post("/memory", { record, policy }).expect(201);
  const check = () =>
    post("/discipline/rules/" + rule.id + "/access", {}).expect(200);
  const focus = (s: object, rev: number) =>
    put("/discipline/settings", {
      settings: { ...initial.settings, ...s },
      expectedRevision: rev,
    });
  await post("/memory", { record, policy }).expect(409);
  await api
    .post(base + "/discipline/rules/" + rule.id + "/access")
    .set(headers)
    .send({})
    .expect(401);
  assert.equal((await check()).body.action, "Denied");
  const realFetch = globalThis.fetch;
  try {
    const goal = await db.goal.create({
      data: { userId: user.id, title: "Programming", level: "Weekly" },
    });
    const task = await db.task.create({
      data: {
        userId: user.id,
        goalId: goal.id,
        title: "Explain array traversal",
        category: "Learning",
        priority: "Normal",
        minutes: 30,
        verification: true,
        status: "Completed",
      },
    });
    await db.planVersion.create({
      data: {
        userId: user.id,
        kind: "Daily",
        period: date,
        startOn: date,
        revision: 1,
        state: "Approved",
        parentIds: [],
        selection: [task.id],
        rationale: "Practice",
        snapshot: {
          slots: [
            {
              id: task.id,
              title: task.title,
              date,
              start: "09:00",
              end: "09:30",
              minutes: 30,
            },
          ],
          goalContext: [],
        },
      },
    });
    await post("/memory", {
      record: {
        ...record,
        kind: "Assessment",
        taskId: task.id,
        answer: "I finished",
        score: 100,
      },
    }).expect(201);
    assert.equal((await state()).actual.completed, 0);
    await put("/assistant/settings", {
      ...defaultAiSettings,
      aiEnabled: true,
      chatSharing: false,
    }).expect(204);
    let score = 90;
    stubOllama((body) =>
      body.messages[0].content.startsWith("Evaluate")
        ? {
            score,
            feedback: "Trace each item through the loop.",
            followup: "What happens on an empty input?",
          }
        : {
            question: "How does traversal handle an empty array?",
            rubric: "Explain zero iterations.",
          },
    );
    const assess = async (taskId?: string) => {
      const q = (
        await post("/assessments/questions", {
          topic: "Arrays",
          mode: "Conceptual",
          taskId,
        }).expect(201)
      ).body;
      await post("/assessments/" + q.id + "/answer", {
        revision: q.revision,
        response: "There are zero iterations.",
      }).expect(200);
    };
    await assess();
    assert.equal((await state()).actual.completed, 0);
    await assess(task.id);
    assert.equal((await state()).actual.completed, 1);
    assert.match((await check()).body.detail, /30 more study minutes/);
    await post("/memory", {
      record: { ...record, title: "Array study", kind: "Study", minutes: 30 },
    }).expect(201);
    const [first, retry] = await Promise.all([check(), check()]);
    assert.equal(first.body.action, "Granted");
    assert.equal(retry.body.expiresAt, first.body.expiresAt);
    const history = () =>
      get("/discipline/history?ruleId=" + rule.id).expect(200);
    assert.equal(
      (await history()).body.events.filter(
        (e: { action: string }) => e.action === "Granted",
      ).length,
      1,
    );
    const session = (await state()).rules[0].session;
    assert.ok(Date.parse(session.expiresAt) <= Date.now() + 3 * 60000);
    await post("/discipline/sessions/" + session.id + "/end", {}).expect(204);
    assert.equal((await state()).rules[0].session, null);
    await check();
    const second = (await state()).rules[0].session;
    await db.disciplineEvent.update({
      where: { id: second.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    assert.equal((await state()).rules[0].session, null);
    await post("/memory", {
      record: { ...record, title: "Games", kind: "Distraction", minutes: 1 },
    }).expect(201);
    assert.equal((await check()).body.action, "Denied");
    await focus({ mode: "Free time" }, initial.revision).expect(204);
    await focus({ mode: "Strict" }, initial.revision).expect(409);
    assert.equal((await check()).body.action, "Granted");
    score = 50;
    await assess(task.id);
    const failed = await state();
    assert.equal(failed.actual.completed, 0);
    assert.equal(failed.rules[0].eligible, false);
    assert.equal((await check()).body.action, "Denied");
    assert.equal((await state()).rules[0].session, null);
    await focus(
      { mode: "Strict", educationalSites: ["example.org"] },
      failed.revision,
    ).expect(204);
    assert.equal((await check()).body.action, "Denied");
    await focus(
      { mode: "Strict", educationalSites: ["LESSONS.EXAMPLE.ORG"] },
      (await state()).revision,
    ).expect(204);
    assert.equal((await check()).body.action, "Exempt");
    const context = await personalContext(
      db,
      user.id,
      "Explain my discipline restriction",
    );
    assert.equal(
      context.restrictionDecisions?.[0].status,
      "Approved educational website",
    );
    await focus({ mode: "Strict" }, (await state()).revision).expect(204);
    await put("/memory/" + rule.id, {
      revision: 1,
      record,
      policy: { ...policy, enabled: false },
    }).expect(200);
    assert.equal((await check()).body.action, "Exempt");
    await api
      .delete(base + "/memory/" + rule.id)
      .set(auth)
      .send({ revision: 2 })
      .expect(204);
    assert.equal((await history()).body.events[0].action, "Removed");
    assert.ok(
      (await get("/personal-data/export")).body.disciplineHistory.length,
    );
    await api
      .delete(base + "/personal-data")
      .set(auth)
      .send({ confirmation: "Erase my personal records" })
      .expect(204);
    assert.equal(await db.disciplineEvent.count(), 0);
    assert.equal((await state()).settings.mode, "Normal focus");
  } finally {
    globalThis.fetch = realFetch;
  }
});

if (process.env.DAYFRAME_LIVE_OLLAMA === "1")
  test("installed Qwen answers from a private calendar record and conducts an assessment", async () => {
    const auth = { ...headers, Cookie: cookie };
    process.env.DAYFRAME_OLLAMA_URL = liveOllama;
    try {
      const status = (
        await api.get("/api/v1/assistant/status").set(auth).expect(200)
      ).body;
      assert.ok(status.available, status.message);
      await api
        .put("/api/v1/assistant/settings")
        .set(auth)
        .send({ ...defaultAiSettings, aiEnabled: true, chatSharing: true })
        .expect(204);
      const room = "Cedar-" + Math.floor(1000 + Math.random() * 9000);
      await api
        .post("/api/v1/events")
        .set(auth)
        .send({
          requestId: randomUUID(),
          repeat: { frequency: "Once", until: null },
          event: {
            title: "Portfolio interview",
            category: "Interview",
            importance: "Normal",
            fixed: true,
            allDay: false,
            timezone: "Asia/Kolkata",
            startDate: "2092-02-05",
            endDate: "2092-02-05",
            startTime: "12:00",
            endTime: "13:00",
            goalId: null,
            location: room,
            notes: "Bring portfolio",
            preparation: "",
            prepMinutes: 0,
            travelBefore: 0,
            travelAfter: 0,
            reminderMinutes: null,
          },
        })
        .expect(201);
      const reply = await api
        .post("/api/v1/assistant/chat")
        .set(auth)
        .send({
          requestId: randomUUID(),
          message:
            "What room is listed for my portfolio interview on 2092-02-05? Give its exact name.",
        })
        .expect(201);
      assert.ok(
        reply.body.advice.includes(room),
        "The local response must identify the room from the database.",
      );
      const saved = (await api.get("/api/v1/assistant/chat").set(auth)).body;
      assert.ok(
        saved.turns.some((t: { id: string }) => t.id === reply.body.id),
      );
      const question = (
        await api
          .post("/api/v1/assessments/questions")
          .set(auth)
          .send({ mode: "Technical interview", topic: "Sorting algorithms" })
          .expect(201)
      ).body;
      const attempt = (
        await api
          .post("/api/v1/assessments/" + question.id + "/answer")
          .set(auth)
          .send({
            revision: question.revision,
            response: "A stable sort preserves the order of equal keys.",
          })
          .expect(200)
      ).body;
      assert.equal(attempt.evaluation.phase, "Reviewed");
      const exercise = (
        await api
          .post("/api/v1/assessments/practical")
          .set(auth)
          .send({
            exercise: "streak",
            source:
              "let best=0,run=0; for(let i=0;i<values.length;i++){run=i>0 && values[i]>values[i-1]?run+1:1;best=Math.max(best,run)} return best;",
            explanation:
              "I track the current and longest contiguous increasing run in one pass.",
          })
          .expect(201)
      ).body;
      assert.ok(exercise.verifiedAt);
      assert.ok(
        exercise.evaluation.results.every((r: { passed: boolean }) => r.passed),
      );
      const review = (
        await api
          .post("/api/v1/assessments/questions")
          .set(auth)
          .send({
            priorId: exercise.id,
            mode: "Technical interview",
            topic: exercise.title,
          })
          .expect(201)
      ).body;
      assert.ok(review.evaluation.codeFeedback && review.title);
    } finally {
      process.env.DAYFRAME_OLLAMA_URL = testOllama;
    }
  });

test("sign-out revokes the token, reauthentication restores preferences, expired sessions fail", async () => {
  await api
    .post("/api/v1/auth/logout")
    .set({ ...headers, Cookie: cookie })
    .send({})
    .expect(204);
  await api
    .get("/api/v1/auth/me")
    .set({ ...headers, Cookie: cookie })
    .expect(401);
  await api
    .post("/api/v1/auth/login")
    .set(headers)
    .send({ ...credentials, password: "incorrect" })
    .expect(401);
  const res = await api
    .post("/api/v1/auth/login")
    .set(headers)
    .send(credentials)
    .expect(204);
  const auth = { ...headers, Cookie: res.get("Set-Cookie")![0].split(";")[0] };
  assert.equal(
    (await api.get("/api/v1/auth/me").set(auth)).body.preferences.theme,
    "dark",
  );
  await db.session.updateMany({ data: { expiresAt: new Date(0) } });
  await api.get("/api/v1/dashboard").set(auth).expect(401);
});

test(
  "desktop and mobile owner workflows in Chrome",
  { skip: !process.env.CHROME_BIN },
  async () => {
    const { chromium } = await import("playwright-core");
    const express = (await import("express")).default;
    const browserOrigin = "http://127.0.0.1:54393";
    const web = createApp(db, browserOrigin, token);
    web.use(express.static("dist/web"));
    web.get("/{*path}", (_req, res) =>
      res.sendFile(path.resolve("dist/web/index.html")),
    );
    const server = web.listen(54393, "127.0.0.1");
    try {
      const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN,
        headless: true,
      });
      try {
        const page = await browser.newPage({
          viewport: { width: 1280, height: 900 },
        });
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        // This suite owns an isolated temporary cluster. Reset the owner fixture
        // to exercise the same first-run link shown by the local launcher.
        await db.user.delete({ where: { email: credentials.email } });
        await page.goto(browserOrigin + "/setup#" + token);
        await page.getByLabel("Your name").fill("Owner");
        await page.getByLabel("Email address").fill(credentials.email);
        await page.getByLabel("Password", { exact: true }).fill(password);
        await page.getByRole("button", { name: "Create workspace" }).click();
        await page
          .getByRole("heading", { name: "Settings", exact: true })
          .waitFor({ timeout: 8000 })
          .catch(async () => {
            throw new Error(
              "Onboarding did not open Settings: " +
                (await page.locator("body").innerText()),
            );
          });
        await page.getByRole("button", { name: "Save preferences" }).click();
        await page
          .getByRole("status")
          .filter({ hasText: "Preferences saved." })
          .waitFor();
        await page.getByRole("button", { name: "Sign out" }).click();
        await page.getByLabel("Email address").fill(credentials.email);
        await page.getByLabel("Password", { exact: true }).fill(password);
        await page.getByRole("button", { name: "Sign in" }).click();
        await page.getByRole("heading", { name: "Welcome, Owner." }).waitFor();
        await page.getByRole("link", { name: "Review preferences" }).click();
        await page.getByLabel("Timezone").fill("Europe/Paris");
        await page.getByLabel("Appearance").selectOption("light");
        await page.getByRole("button", { name: "Save preferences" }).click();
        await page
          .getByRole("status")
          .filter({ hasText: "Preferences saved." })
          .waitFor();
        await page.reload();
        assert.equal(
          await page.getByLabel("Timezone").inputValue(),
          "Europe/Paris",
        );
        await page
          .getByRole("link", { name: "AI Assistant", exact: true })
          .click();
        await page.getByRole("heading", { name: "Conversation" }).waitFor();
        await page.getByRole("button", { name: "Plan my day" }).click();
        assert.match(
          await page.getByLabel("Your message").inputValue(),
          /calendar/,
        );
        assert.equal(
          await page.getByRole("button", { name: "Send message" }).isEnabled(),
          false,
        );
        await page
          .getByRole("link", { name: "AI Configuration", exact: true })
          .first()
          .click();
        const realFetch = globalThis.fetch;
        try {
          stubOllama(() => ({
            answer: "Start with your highest-priority learning goal.",
          }));
          await page.getByLabel("Enable local AI").check();
          await page.getByLabel("Use personal memory in AI requests").check();
          await page.getByRole("button", { name: "Save AI settings" }).click();
          await page.getByText("AI settings saved.", { exact: true }).waitFor();
          await page
            .getByRole("link", { name: "Back to AI Assistant" })
            .click();
          await page.getByRole("button", { name: "Review my goals" }).click();
          await page.getByRole("button", { name: "Send message" }).click();
          await page
            .locator(".reply-message")
            .getByText("Start with your highest-priority learning goal.", {
              exact: true,
            })
            .waitFor();
          await page.reload();
          await page.locator(".reply-message").waitFor();
          await page.getByText("Message options", { exact: true }).click();
          await page
            .getByRole("link", { name: "Review and save memory" })
            .click();
          await page
            .getByLabel("Title", { exact: true })
            .fill("Keep study work focused");
          await page.getByRole("button", { name: "Save record" }).click();
          await page.getByText("Record saved.", { exact: true }).waitFor();
          await page.getByRole("button", { name: "Edit record" }).click();
          await page
            .getByLabel("Details", { exact: true })
            .fill("Practice a small example first.");
          await page.getByRole("button", { name: "Save record" }).click();
          await page
            .getByText("Practice a small example first.", { exact: true })
            .waitFor();
          await page
            .getByRole("link", { name: "Back to conversation" })
            .click();
          await page.setViewportSize({ width: 375, height: 812 });
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          );
          await page.getByText("Growth profile", { exact: true }).click();
          await page.getByLabel("Current skills").waitFor();
          await page.setViewportSize({ width: 1280, height: 900 });
        } finally {
          globalThis.fetch = realFetch;
        }
        await page
          .getByRole("link", { name: "Discipline Manager", exact: true })
          .click();
        await page.getByRole("button", { name: "Add restriction" }).click();
        await page
          .getByLabel("Application or website name")
          .fill("Lecture library");
        await page.getByLabel("Target type").selectOption("website");
        await page.getByLabel("Website hostname").fill("learn.example.org");
        await page.getByRole("button", { name: "Save record" }).click();
        await page
          .getByRole("button", { name: "Check simulated access" })
          .click();
        await page.getByRole("status").filter({ hasText: "Denied" }).waitFor();
        await page
          .getByLabel("Approved educational websites")
          .fill("learn.example.org");
        await page.getByRole("button", { name: "Save focus settings" }).click();
        await page
          .getByRole("status")
          .filter({ hasText: "Focus settings saved." })
          .waitFor();
        await page.reload();
        await page
          .getByText("Approved educational website", { exact: true })
          .waitFor();
        await page
          .getByText("View restriction history", { exact: true })
          .click();
        await page
          .getByText("Lecture library · Denied", { exact: true })
          .waitFor();
        await page.setViewportSize({ width: 375, height: 812 });
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.getByRole("link", { name: "My Goals", exact: true }).click();
        await page
          .getByRole("button", { name: "Weekly Goal", exact: true })
          .waitFor();
        assert.equal(await page.getByLabel("Parent goal").count(), 0);
        assert.equal(await page.getByLabel("Goal horizon").count(), 0);
        await page
          .getByRole("button", { name: "Daily Goal", exact: true })
          .click();
        await page.getByLabel("Estimated time (minutes)").waitFor();
        await page
          .getByRole("button", { name: "Weekly Goal", exact: true })
          .click();
        await page.getByLabel("Goal title").fill("Finish a portfolio");
        await page
          .getByLabel("Detailed Goal Description")
          .fill("Build a responsive portfolio.");
        await page
          .getByLabel("Expected outcome")
          .fill("Publish the contact page");
        await page.getByLabel("Target date").fill("2090-01-31");
        await page
          .getByRole("button", { name: "Save Goal", exact: true })
          .click();
        await page.getByText("Goal saved.", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Edit", exact: true }).click();
        await page
          .getByLabel("Detailed Goal Description")
          .fill("Build a responsive portfolio with accessible forms.");
        await page
          .getByRole("button", { name: "Save changes", exact: true })
          .click();
        await page.getByText("Goal changes saved.", { exact: true }).waitFor();
        await page.getByRole("link", { name: "Settings", exact: true }).click();
        await page
          .getByRole("link", { name: "Goal Configuration", exact: true })
          .click();
        for (const level of ["Life", "Yearly"]) {
          await page.getByLabel("Objective type").selectOption(level);
          await page.getByLabel("Goal title").fill(level + " direction");
          await page
            .getByLabel("Detailed Goal Description")
            .fill("Ship real projects and learn from users.");
          await page.getByLabel("Expected outcome").fill("A deployed project");
          if (level === "Life") {
            await page.getByLabel("Reason or purpose").fill("Meaningful work");
            await page
              .getByLabel("Long-term direction")
              .fill("Build useful software");
          }
          await page
            .getByRole("button", { name: "Save Goal", exact: true })
            .click();
          await page
            .getByRole("heading", { name: level + " direction", exact: true })
            .waitFor();
        }
        await page
          .getByRole("link", { name: "Goal History", exact: true })
          .click();
        await page
          .getByText("Finish a portfolio", { exact: false })
          .first()
          .click();
        await page
          .locator("summary")
          .filter({ hasText: /^Edited ·/ })
          .first()
          .click();
        await page
          .getByText("Build a responsive portfolio with accessible forms.", {
            exact: true,
          })
          .waitFor();
        await page.getByRole("link", { name: "Tasks", exact: true }).click();
        await page.getByLabel("Task title").fill("Design the contact page");
        await page
          .getByRole("button", { name: "Add task", exact: true })
          .click();
        await page.getByText("Task added.", { exact: true }).waitFor();
        await page
          .getByRole("link", { name: "Growth Planner", exact: true })
          .click();
        for (const kind of ["Monthly", "Weekly", "Daily"]) {
          if (kind === "Daily") {
            await page
              .getByRole("link", { name: "Daily Planner", exact: true })
              .click();
            await page
              .getByRole("heading", { name: "Morning review", exact: true })
              .waitFor();
          } else await page.getByLabel("Plan horizon").selectOption(kind);
          await page.getByLabel("Earliest scheduling date").fill("2090-01-09");
          await page
            .getByRole("checkbox", { name: /Design the contact page/ })
            .check();
          await page
            .getByLabel("Planning notes or reason for change")
            .fill("Reserve portfolio time");
          await page
            .getByRole("button", {
              name: "Generate " + kind.toLowerCase() + " proposal",
            })
            .click({ timeout: 3500 })
            .catch(async () => {
              throw new Error(
                kind +
                  " proposal unavailable: " +
                  (await page.locator("body").innerText()) +
                  " Other errors: " +
                  errors.join(" | ") +
                  " checked: " +
                  (await page.locator("input:checked").count()),
              );
            });
          await page
            .getByRole("button", { name: "Approve plan", exact: true })
            .click();
          await page.getByText("Plan approved.", { exact: true }).waitFor();
        }
        const nav = page.getByRole("navigation", { name: "Main navigation" });
        await nav.getByRole("link", { name: "Calendar", exact: true }).click();
        const add = page.getByRole("button", {
          name: "Add event",
          exact: true,
        });
        await add.waitFor();
        for (const view of ["Day", "Week", "Agenda", "Month"])
          await page.getByRole("button", { name: view, exact: true }).click();
        await add.click();
        const dialog = page.getByRole("dialog");
        await dialog.getByLabel("Event title").fill("Weekend camping");
        await dialog
          .getByLabel("Category", { exact: true })
          .selectOption("Camping");
        await dialog.getByLabel("Location").fill("Campsite");
        await dialog
          .getByRole("button", { name: "Save event", exact: true })
          .click();
        await dialog
          .getByRole("heading", { name: "Weekend camping", exact: true })
          .waitFor();
        await dialog.getByLabel("Travel documents", { exact: true }).check();
        await dialog
          .getByRole("button", { name: "Approve selected tasks" })
          .click();
        await dialog.getByText(/preparation tasks added/).waitFor();
        await dialog.getByRole("button", { name: "Edit occurrence" }).click();
        await dialog.getByLabel("Event title").fill("Weekend at camp");
        await dialog.getByRole("button", { name: "Save occurrence" }).click();
        await dialog
          .getByRole("heading", { name: "Weekend at camp" })
          .waitFor();
        await dialog
          .getByRole("button", { name: "Close event dialog" })
          .click();
        await nav
          .getByRole("link", { name: "Daily Life Manager", exact: true })
          .click();
        await page.getByRole("heading", { name: "Trips & packing" }).waitFor();
        await page
          .getByRole("button", { name: /Weekend at camp/ })
          .first()
          .click();
        await dialog
          .getByRole("heading", { name: "Weekend at camp" })
          .waitFor();
        await page.keyboard.press("Escape");
        await page.setViewportSize({ width: 375, height: 812 });
        await page
          .getByRole("navigation", { name: "Calendar sections" })
          .getByRole("link", { name: "Calendar", exact: true })
          .click();
        await page.getByRole("button", { name: "Agenda", exact: true }).click();
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        await page.getByRole("button", { name: "Open navigation" }).click();
        await page.getByRole("link", { name: "My Goals", exact: true }).click();
        await page
          .getByRole("button", { name: "Daily Goal", exact: true })
          .click();
        await page.getByLabel("Estimated time (minutes)").waitFor();
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        await page.getByRole("button", { name: "Open navigation" }).click();
        await page
          .getByRole("link", { name: "Dashboard", exact: true })
          .click();
        await page.getByRole("heading", { name: "Welcome, Owner." }).waitFor();
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        await page.getByRole("button", { name: "Open navigation" }).click();
        await page.getByRole("button", { name: "Sign out" }).click();
        await page.getByRole("button", { name: "Sign in" }).waitFor();
        assert.deepEqual(errors, []);
      } finally {
        await browser.close();
      }
    } finally {
      server.close();
    }
  },
);
