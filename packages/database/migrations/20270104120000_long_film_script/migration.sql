-- A long film's script, kept apart from the production plan until the creator approves and starts it. One new table; no
-- existing data changes.
CREATE TABLE IF NOT EXISTS "long_film_scripts" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "targetSeconds" INTEGER NOT NULL,
    "script" JSONB NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "approvedCredits" INTEGER,
    "startedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "long_film_scripts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "long_film_scripts_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "creative_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "long_film_scripts_projectId_key" ON "long_film_scripts"("projectId");
