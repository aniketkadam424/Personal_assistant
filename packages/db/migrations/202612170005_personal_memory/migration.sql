BEGIN;
CREATE TABLE "PersonalRecord" (
  id UUID PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, title TEXT NOT NULL, details TEXT NOT NULL, "recordedOn" TEXT NOT NULL,
  minutes INTEGER CHECK (minutes BETWEEN 1 AND 1440), answer TEXT, score INTEGER CHECK (score BETWEEN 0 AND 100),
  "goalId" UUID REFERENCES "Goal"(id) ON DELETE SET NULL,
  "taskId" UUID REFERENCES "Task"(id) ON DELETE SET NULL,
  "eventId" UUID REFERENCES "CalendarEvent"(id) ON DELETE SET NULL,
  "turnId" UUID REFERENCES "Consultation"(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 1, "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "PersonalRecord_userId_kind_recordedOn_idx" ON "PersonalRecord" ("userId",kind,"recordedOn");
CREATE INDEX "PersonalRecord_userId_turnId_idx" ON "PersonalRecord" ("userId","turnId");
CREATE TABLE "TaskStatusEvent" (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "taskId" UUID NOT NULL REFERENCES "Task"(id) ON DELETE CASCADE,
  status TEXT NOT NULL, progress INTEGER NOT NULL, baseline BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);
CREATE INDEX "TaskStatusEvent_taskId_createdAt_idx" ON "TaskStatusEvent" ("taskId","createdAt");
INSERT INTO "TaskStatusEvent" ("taskId",status,progress,baseline) SELECT id,status,progress,true FROM "Task";
CREATE FUNCTION record_task_progress() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.progress IS DISTINCT FROM OLD.progress THEN
    INSERT INTO "TaskStatusEvent" ("taskId",status,progress) VALUES (NEW.id, NEW.status, NEW.progress);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER task_progress AFTER INSERT OR UPDATE OF status,progress ON "Task" FOR EACH ROW EXECUTE FUNCTION record_task_progress();
COMMIT;
