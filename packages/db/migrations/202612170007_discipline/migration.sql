BEGIN;
ALTER TABLE "UserPreferences" ADD COLUMN "disciplineSettings" JSONB,
    ADD COLUMN "disciplineRevision" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "DisciplineEvent" (
    "id" UUID PRIMARY KEY,
    "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
    "ruleId" UUID,
    "title" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3),
    "endedAt" TIMESTAMPTZ(3)
);
CREATE INDEX "DisciplineEvent_userId_createdAt_id_idx" ON "DisciplineEvent"("userId","createdAt","id");
CREATE INDEX "DisciplineEvent_userId_ruleId_expiresAt_idx" ON "DisciplineEvent"("userId","ruleId","expiresAt");
COMMIT;
