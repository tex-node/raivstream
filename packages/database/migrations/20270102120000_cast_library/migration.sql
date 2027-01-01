-- Cast library: people and characters an account keeps to cast in any film or story.
-- Additive: one table and one nullable column, no backfill.
CREATE TABLE IF NOT EXISTS "saved_cast_members" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "pictureUrl" TEXT NOT NULL,
    "isRealPerson" BOOLEAN NOT NULL DEFAULT false,
    "consentText" TEXT,
    "consentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saved_cast_members_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "saved_cast_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "saved_cast_members_userId_pictureUrl_key" ON "saved_cast_members"("userId", "pictureUrl");

ALTER TABLE "character_reference_assets" ADD COLUMN IF NOT EXISTS "castMemberId" TEXT;
CREATE INDEX IF NOT EXISTS "character_reference_assets_castMemberId_idx" ON "character_reference_assets"("castMemberId");
-- Cascade: removing someone from the library must also take their picture out of every project.
ALTER TABLE "character_reference_assets" DROP CONSTRAINT IF EXISTS "character_reference_assets_castMemberId_fkey";
ALTER TABLE "character_reference_assets"
    ADD CONSTRAINT "character_reference_assets_castMemberId_fkey" FOREIGN KEY ("castMemberId") REFERENCES "saved_cast_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;
