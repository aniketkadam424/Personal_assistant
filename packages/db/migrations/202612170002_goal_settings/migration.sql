BEGIN;
-- AlterTable
ALTER TABLE "UserPreferences" ADD COLUMN     "defaultGoalPriority" TEXT NOT NULL DEFAULT 'Normal',
ADD COLUMN     "defaultGoalType" TEXT NOT NULL DEFAULT 'Weekly';

-- AlterTable
ALTER TABLE "Goal" ADD COLUMN     "completedAt" TIMESTAMPTZ(3),
ADD COLUMN     "conditions" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "description" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "direction" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "estimatedMinutes" INTEGER,
ADD COLUMN     "expectedOutcome" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "milestones" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "priority" TEXT NOT NULL DEFAULT 'Normal',
ADD COLUMN     "progress" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "progressNotes" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "purpose" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "state" TEXT NOT NULL DEFAULT 'Active',
ADD COLUMN     "successCriteria" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "targetYear" INTEGER;

-- CreateTable
CREATE TABLE "GoalEvent" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "goalId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GoalEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GoalEvent_goalId_createdAt_idx" ON "GoalEvent"("goalId", "createdAt");

-- AddForeignKey
ALTER TABLE "GoalEvent" ADD CONSTRAINT "GoalEvent_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "Goal"("id") ON DELETE CASCADE ON UPDATE CASCADE;


UPDATE "Goal" SET state='Completed', progress=100 WHERE completed;
ALTER TABLE "Goal" ADD CHECK (state IN ('Active','Completed','Cancelled','Archived') AND completed = (state='Completed')),
 ADD CHECK (progress BETWEEN 0 AND 100), ADD CHECK ("estimatedMinutes" BETWEEN 1 AND 1440),
 ADD CHECK (priority IN ('High','Normal','Low'));

INSERT INTO "GoalEvent" ("goalId",action,snapshot)
 SELECT id,'Migration baseline',to_jsonb(g) - 'userId' FROM "Goal" g;

CREATE FUNCTION record_goal_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO "GoalEvent" ("goalId",action,snapshot)
 VALUES (NEW.id,CASE WHEN TG_OP='INSERT' THEN 'Created'
                     WHEN OLD.state IS DISTINCT FROM NEW.state THEN NEW.state
                     ELSE 'Edited' END,to_jsonb(NEW) - 'userId');
 RETURN NEW;
END;
$$;
CREATE TRIGGER goal_snapshot AFTER INSERT OR UPDATE ON "Goal"
 FOR EACH ROW EXECUTE FUNCTION record_goal_snapshot();

COMMIT;
