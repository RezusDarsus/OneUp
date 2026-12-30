-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaskOccurrence_participantId_status_dueDate_idx" ON "TaskOccurrence"("participantId", "status", "dueDate");
