import type { PersonalRecord, PrismaClient, Prisma } from "@prisma/client";
import { z } from "zod";

import { localStatus, withModel, ollama } from "./ai-provider.js";
// Reuse the selected generation model so embedding and chat never need two loaded models.
async function embedding(db: PrismaClient, userId: string, input: string) {
  const profile = await db.growthProfile.findUnique({
    where: { userId },
    select: { aiModel: true, aiEnabled: true, chatSharing: true },
  });
  if (!profile?.aiEnabled || !profile.chatSharing) return null;
  const [table] = await db.$queryRaw<
    { available: boolean }[]
  >`SELECT to_regclass('"PersonalRecordVector"') IS NOT NULL AS available`;
  if (!table.available) return null;
  return withModel(async () => {
    if (!(await localStatus(profile.aiModel)).available) return null;
    const payload = await ollama(
      "/api/embed",
      {
        model: profile.aiModel,
        input: input.slice(0, 2200),
        options: { num_ctx: 2048 },
        keep_alive: "45s",
      },
      45000,
    );
    const [vector] = z
      .array(z.array(z.number().finite()).min(1).max(16000))
      .min(1)
      .parse(payload.embeddings);
    return { model: profile.aiModel, value: JSON.stringify(vector) };
  });
}
export async function indexMemory(db: PrismaClient, row: PersonalRecord) {
  try {
    const vector = await embedding(
      db,
      row.userId,
      [row.kind, row.title, row.details, row.answer].filter(Boolean).join("\n"),
    );
    if (vector)
      await db.$executeRaw`INSERT INTO "PersonalRecordVector" ("recordId",revision,model,embedding)
      SELECT id,revision,${vector.model},${vector.value}::vector FROM "PersonalRecord" WHERE id=${row.id}::uuid AND revision=${row.revision}
      ON CONFLICT ("recordId") DO UPDATE SET revision=EXCLUDED.revision,model=EXCLUDED.model,embedding=EXCLUDED.embedding`;
  } catch {
    /* A missing local model must not prevent saving the authoritative record. */
  }
}
export async function queryEmbedding(
  db: PrismaClient,
  userId: string,
  text: string,
) {
  try {
    const profile = await db.growthProfile.findUnique({
      where: { userId },
      select: { aiEnabled: true, chatSharing: true },
    });
    return profile?.aiEnabled && profile.chatSharing
      ? await embedding(db, userId, text)
      : null;
  } catch {
    return null;
  }
}
export type QueryVector = Awaited<ReturnType<typeof queryEmbedding>>;
export async function semanticIds(
  tx: Prisma.TransactionClient,
  userId: string,
  query: QueryVector,
) {
  if (!query) return [];
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT r.id FROM "PersonalRecord" r
    JOIN "PersonalRecordVector" v ON v."recordId"=r.id AND v.revision=r.revision
    WHERE r."userId"=${userId}::uuid AND v.model=${query.model} AND vector_dims(v.embedding)=vector_dims(${query.value}::vector)
    ORDER BY v.embedding <=> ${query.value}::vector LIMIT 6`;
  return rows.map((r) => r.id);
}

export async function memoryIndexStatus(
  db: PrismaClient,
  userId: string,
  model: string,
) {
  const [table] = await db.$queryRaw<
    { available: boolean }[]
  >`SELECT to_regclass('"PersonalRecordVector"') IS NOT NULL AS available`;
  const total = await db.personalRecord.count({ where: { userId } });
  if (!table.available) return { available: false, indexed: 0, total };
  const [row] = await db.$queryRaw<
    { count: number }[]
  >`SELECT count(*)::int AS count FROM "PersonalRecordVector" v JOIN "PersonalRecord" r ON r.id=v."recordId" AND r.revision=v.revision WHERE r."userId"=${userId}::uuid AND v.model=${model}`;
  return { available: true, indexed: row.count, total };
}
export async function reindexPage(
  db: PrismaClient,
  userId: string,
  model: string,
) {
  const status = await memoryIndexStatus(db, userId, model);
  if (!status.available || status.indexed === status.total) return status;
  const rows = await db.$queryRaw<
    { id: string }[]
  >`SELECT r.id FROM "PersonalRecord" r WHERE r."userId"=${userId}::uuid AND NOT EXISTS (SELECT FROM "PersonalRecordVector" v WHERE v."recordId"=r.id AND v.revision=r.revision AND v.model=${model}) ORDER BY r."updatedAt" DESC LIMIT 6`;
  for (const { id } of rows) {
    const record = await db.personalRecord.findFirst({ where: { id, userId } });
    if (record) await indexMemory(db, record);
  }
  return memoryIndexStatus(db, userId, model);
}
