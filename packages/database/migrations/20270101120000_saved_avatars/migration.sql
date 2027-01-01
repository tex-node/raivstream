-- "My avatar": a person's own photo, kept to reuse, with a record of their consent. Additive: one table, no backfill.
CREATE TABLE IF NOT EXISTS "saved_avatars" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "pictureRef" TEXT NOT NULL,
    "consentText" TEXT NOT NULL,
    "consentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_avatars_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "saved_avatars_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "saved_avatars_pictureRef_key" ON "saved_avatars"("pictureRef");
CREATE INDEX IF NOT EXISTS "saved_avatars_userId_createdAt_idx" ON "saved_avatars"("userId", "createdAt");
