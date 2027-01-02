-- CreateTable
CREATE TABLE "story_guide_suggestions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "chapterId" TEXT,
    "episodeId" TEXT,
    "styles" TEXT[],
    "title" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "why" TEXT NOT NULL,
    "keep" INTEGER NOT NULL,
    "baseHash" TEXT NOT NULL,
    "detail" JSONB,
    "status" TEXT NOT NULL DEFAULT 'OFFERED',
    "decidedAt" TIMESTAMP(3),
    "countsForLeaning" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "story_guide_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "story_guide_suggestions_userId_createdAt_idx" ON "story_guide_suggestions"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "story_guide_suggestions_batchId_idx" ON "story_guide_suggestions"("batchId");

-- CreateIndex
CREATE INDEX "story_guide_suggestions_chapterId_status_idx" ON "story_guide_suggestions"("chapterId", "status");

-- CreateIndex
CREATE INDEX "story_guide_suggestions_episodeId_status_idx" ON "story_guide_suggestions"("episodeId", "status");

-- AddForeignKey
ALTER TABLE "story_guide_suggestions" ADD CONSTRAINT "story_guide_suggestions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "story_guide_suggestions" ADD CONSTRAINT "story_guide_suggestions_chapterId_fkey" FOREIGN KEY ("chapterId") REFERENCES "story_chapters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "story_guide_suggestions" ADD CONSTRAINT "story_guide_suggestions_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "creative_episodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

