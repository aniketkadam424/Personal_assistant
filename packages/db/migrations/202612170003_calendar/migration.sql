BEGIN;
-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "preparationKey" TEXT,
ADD COLUMN     "sourceEventId" UUID;

-- AlterTable
ALTER TABLE "Consultation" ADD COLUMN     "purpose" TEXT NOT NULL DEFAULT 'Roadmap';

-- CreateTable
CREATE TABLE "CalendarEvent" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "goalId" UUID,
    "seriesId" UUID,
    "recurrence" TEXT NOT NULL DEFAULT 'Once',
    "repeatUntil" TEXT,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "importance" TEXT NOT NULL,
    "fixed" BOOLEAN NOT NULL,
    "allDay" BOOLEAN NOT NULL,
    "timezone" TEXT NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "reservedFrom" TIMESTAMPTZ(3) NOT NULL,
    "reservedUntil" TIMESTAMPTZ(3) NOT NULL,
    "location" TEXT NOT NULL,
    "notes" TEXT NOT NULL,
    "preparation" TEXT NOT NULL,
    "prepMinutes" INTEGER NOT NULL,
    "travelBefore" INTEGER NOT NULL,
    "travelAfter" INTEGER NOT NULL,
    "reminderMinutes" INTEGER,
    "remindAt" TIMESTAMPTZ(3),
    "dismissedAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CalendarEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PackingItem" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "packed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PackingItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CalendarEvent_userId_reservedFrom_reservedUntil_idx" ON "CalendarEvent"("userId", "reservedFrom", "reservedUntil");

-- CreateIndex
CREATE INDEX "CalendarEvent_userId_remindAt_dismissedAt_idx" ON "CalendarEvent"("userId", "remindAt", "dismissedAt");

-- CreateIndex
CREATE INDEX "CalendarEvent_userId_seriesId_idx" ON "CalendarEvent"("userId", "seriesId");

-- CreateIndex
CREATE UNIQUE INDEX "PackingItem_eventId_label_key" ON "PackingItem"("eventId", "label");

-- CreateIndex
CREATE UNIQUE INDEX "Task_sourceEventId_preparationKey_key" ON "Task"("sourceEventId", "preparationKey");

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_sourceEventId_fkey" FOREIGN KEY ("sourceEventId") REFERENCES "CalendarEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarEvent" ADD CONSTRAINT "CalendarEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarEvent" ADD CONSTRAINT "CalendarEvent_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "Goal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PackingItem" ADD CONSTRAINT "PackingItem_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "CalendarEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CalendarEvent" ADD CHECK ("endsAt">"startsAt" AND "reservedFrom"<="startsAt" AND "reservedUntil">="endsAt" AND "travelBefore">=0 AND "travelAfter">=0 AND "prepMinutes">=0);
COMMIT;
