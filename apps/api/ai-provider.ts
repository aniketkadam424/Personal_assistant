import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { PlanningError, requireRule } from "./planning.js";
import {
  defaultAiSettings,
  modelName,
  type AiStatus,
} from "../../packages/contracts/planning.js";

type Options = Pick<
  typeof defaultAiSettings,
  "aiModel" | "temperature" | "contextWindow"
>;
const address = () => {
  const url = new URL(
    process.env.DAYFRAME_OLLAMA_URL ?? "http://127.0.0.1:11434",
  );
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new PlanningError("Set a loopback HTTP address for Ollama.", 503);
  return url.origin;
};
let running = false;
export async function withModel<T>(run: () => Promise<T>) {
  if (running)
    throw new PlanningError(
      "The local model is busy. Try again when it finishes.",
      429,
    );
  running = true;
  try {
    return await run();
  } finally {
    running = false;
  }
}
export async function ollama(path: string, body?: unknown, timeout = 3000) {
  try {
    const response = await fetch(address() + path, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
      ...(body !== undefined && {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    if (!response.ok)
      throw new PlanningError(
        response.status === 404
          ? "The selected model is unavailable. Install it using the command in AI Configuration."
          : "Ollama could not complete the request. Check the local runtime and available memory.",
        503,
      );
    return await response.json();
  } catch (e) {
    if (e instanceof PlanningError) throw e;
    throw new PlanningError(
      e instanceof Error && e.name === "TimeoutError"
        ? "Ollama timed out. Try a shorter message or smaller context window."
        : "Ollama is offline. Start Ollama on this Mac and test the connection in AI Configuration.",
      503,
    );
  }
}
export async function localStatus(
  model = defaultAiSettings.aiModel,
): Promise<AiStatus> {
  const result: AiStatus = {
    address: "http://127.0.0.1:11434",
    connected: false,
    available: false,
    models: [],
    message: "",
    busy: running,
  };
  try {
    result.address = address();
    const tags = z
      .object({ models: z.array(z.object({ name: z.string() })) })
      .parse(await ollama("/api/tags"));
    result.connected = true;
    result.models = tags.models
      .map((m) => m.name)
      .filter((m) => modelName.safeParse(m).success);
    if (result.models.includes(model)) {
      const details = await ollama("/api/show", { model });
      result.available =
        !details.remote_model &&
        !details.remote_host &&
        !!details.details?.parameter_size &&
        !!details.model_info &&
        Object.keys(details.model_info).length > 0;
      result.message = result.available
        ? "Local model ready."
        : "Choose a model with locally installed weights.";
    } else
      result.message =
        "Model unavailable. Run ollama pull " + model + " on this Mac.";
  } catch (e) {
    result.message = (e as Error).message;
  }
  return result;
}
export async function reserveAI(
  tx: Prisma.TransactionClient,
  userId: string,
  question: string,
  purpose: string,
  _context: unknown,
  requestId?: string,
) {
  const profile = await tx.growthProfile.findUnique({ where: { userId } });
  requireRule(profile?.aiEnabled, "Enable local AI in AI Configuration first.");
  if (purpose === "Chat")
    requireRule(
      profile.chatSharing,
      "Enable personal context in AI Configuration first.",
    );
  const { id } = await tx.consultation.create({
    data: { id: requestId, userId, question, purpose },
    select: { id: true },
  });
  return {
    id,
    options: {
      aiModel: profile.aiModel,
      temperature: profile.temperature,
      contextWindow: profile.contextWindow,
    },
  };
}
function slim(value: unknown, count: number, length: number): unknown {
  if (typeof value === "string") return value.slice(0, length);
  if (Array.isArray(value))
    return value.slice(0, count).map((v) => slim(v, count, length));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([, v]) =>
            v !== null &&
            v !== undefined &&
            v !== "" &&
            !(Array.isArray(v) && !v.length),
        )
        .map(([k, v]) => [k, slim(v, count, length)]),
    );
  return value;
}
export function fitContext(raw: unknown, prompt: string, options: Options) {
  const { personalContext, ...anchor } = JSON.parse(
    JSON.stringify(raw),
  ) as Record<string, unknown>;
  const context = {
    ...(personalContext && typeof personalContext === "object"
      ? personalContext
      : {}),
    ...anchor,
  } as Record<string, unknown>;
  const budget = Math.max(
    1300,
    (options.contextWindow - 760) * 2 - Buffer.byteLength(prompt),
  );
  const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v));
  const result: Record<string, unknown> = {};
  // Keep the actual question and assessment submission intact. A partially graded answer is misleading.
  for (const key of [
    "question",
    "response",
    "topic",
    "rubric",
    "mode",
    "difficulty",
    "explanation",
    "focusMode",
    "title",
    "goal",
    "skills",
    "experience",
    "target",
    "growthProfile",
    "today",
    "rhythm",
    "calendarWindow",
  ]) {
    if (context[key] !== undefined && context[key] !== null)
      result[key] = ["question", "response", "rubric"].includes(key)
        ? context[key]
        : slim(context[key], 2, 250);
  }
  if (bytes(result) > budget)
    throw new PlanningError(
      "This input exceeds the local context window. Shorten the message or increase the context setting.",
      400,
    );
  const preferred = [
    "restrictionDecisions",
    "dailyEligibility",
    "prior",
    "task",
    "personalRecords",
    "calendarEvents",
    "tasks",
    "approvedGoals",
    "recentConversation",
    "highLevelObjectives",
    "approvedPlans",
    "weeklyObjectives",
    "currentPeriod",
    "previousPeriod",
    "recentMissedTaskReviews",
    "relatedPlans",
  ];
  const fields = [...new Set([...preferred, ...Object.keys(context)])].filter(
    (k) => !(k in result) && context[k] != null,
  );
  // Round-robin allocation gives different modules room before adding additional records from any one list.
  for (let index = 0; index < 6; index++)
    for (const key of fields) {
      const value = context[key];
      if (!Array.isArray(value)) {
        if (index === 0) {
          const candidate = slim(value, 4, 210);
          if (bytes({ ...result, [key]: candidate }) <= budget)
            result[key] = candidate;
        }
        continue;
      }
      if (value[index] === undefined) continue;
      const selected = (result[key] as unknown[] | undefined) ?? [];
      const candidate =
        key === "recentConversation"
          ? [slim(value[value.length - 1 - index], 2, 200), ...selected]
          : [...selected, slim(value[index], 2, 200)];
      if (bytes({ ...result, [key]: candidate }) <= budget)
        result[key] = candidate;
    }
  return result;
}
export async function askAI(
  prompt: string,
  context: unknown,
  options: Options,
  schema?: object,
) {
  return withModel(async () => {
    const status = await localStatus(options.aiModel);
    if (!status.available) throw new PlanningError(status.message, 503);
    const data = await ollama(
      "/api/chat",
      {
        model: options.aiModel,
        stream: false,
        think: false,
        keep_alive: "45s",
        format: schema ?? "json",
        options: {
          num_ctx: options.contextWindow,
          temperature: options.temperature,
          num_predict: 700,
        },
        messages: [
          { role: "system", content: prompt },
          {
            role: "user",
            content: JSON.stringify(fitContext(context, prompt, options)),
          },
        ],
      },
      100000,
    );
    if (data.done === false || !data.message?.content)
      throw new PlanningError(
        "The local model returned an incomplete response.",
        502,
      );
    return { content: JSON.parse(data.message.content) };
  });
}
