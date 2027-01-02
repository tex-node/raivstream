-- Clip editor: which of a person's own videos to join, and the videos made from them. Additive: two tables, no backfill.
CREATE TABLE IF NOT EXISTS "clip_edits" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "shape" TEXT NOT NULL,
    "clips" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clip_edits_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "clip_edits_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "clip_edits_userId_updatedAt_idx" ON "clip_edits"("userId", "updatedAt");

CREATE TABLE IF NOT EXISTS "clip_edit_exports" (
    "id" TEXT NOT NULL,
    "editId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "StoryVideoExportStatus" NOT NULL DEFAULT 'PENDING',
    "sourceHash" TEXT NOT NULL,
    "shape" TEXT NOT NULL,
    "clips" JSONB NOT NULL,
    "fileRef" TEXT,
    "durationSeconds" DOUBLE PRECISION,
    "errorMessage" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clip_edit_exports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "clip_edit_exports_editId_fkey" FOREIGN KEY ("editId") REFERENCES "clip_edits"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "clip_edit_exports_editId_sourceHash_key" ON "clip_edit_exports"("editId", "sourceHash");
CREATE INDEX IF NOT EXISTS "clip_edit_exports_userId_status_idx" ON "clip_edit_exports"("userId", "status");
