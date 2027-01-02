-- Guided UGC videos: the answers behind an edit, and what its finished video must say about itself. Additive, no backfill.
ALTER TABLE "clip_edits" ADD COLUMN IF NOT EXISTS "guide" JSONB;
ALTER TABLE "clip_edit_exports" ADD COLUMN IF NOT EXISTS "label" TEXT;
ALTER TABLE "clip_edit_exports" ADD COLUMN IF NOT EXISTS "madeWithAi" BOOLEAN NOT NULL DEFAULT false;
