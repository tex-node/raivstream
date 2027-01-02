import { Prisma, type PrismaClient } from '@raivstream/database';
import { z } from 'zod';
import { CREDIT_PACKAGES } from './creditPacks';

/**
 * Who uses Raivstream, for admins: likes, followers and what each person has paid, with filters and a spreadsheet.
 *
 * Likes are added up from the person's videos, because `User.totalLikes` is never updated. Payments are stored as the
 * credits bought, not the money, so the amount is the pack's price today. A purchase that matches no pack is counted
 * separately and never guessed. Subscription payments are not stored at all: only the subscription itself is shown.
 */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}, 'Not a real date');

export const userInsightFilters = z.object({
  search: z.string().trim().max(200).optional(),
  role: z.enum(['VIEWER', 'CREATOR', 'MODERATOR', 'ADMIN']).optional(),
  tier: z.enum(['FREE', 'VIEWER', 'CREATOR']).optional(),
  /** What the person has paid for. */
  paid: z.enum(['credits', 'subscription', 'nothing']).optional(),
  /** First and last day joined, both included (UTC). */
  joinedFrom: day.optional(),
  joinedTo: day.optional(),
  minFollowers: z.number().int().min(0).max(1_000_000_000).optional(),
  minLikes: z.number().int().min(0).max(1_000_000_000).optional(),
  sort: z.enum(['newest', 'oldest', 'followers', 'likes', 'paid', 'credits']).default('newest'),
});
export type UserInsightFilters = z.infer<typeof userInsightFilters>;

/** The most people in one spreadsheet. */
export const EXPORT_LIMIT = 10_000;

const ORDER: Record<UserInsightFilters['sort'], Prisma.Sql> = {
  newest: Prisma.sql`"createdAt" DESC`,
  oldest: Prisma.sql`"createdAt" ASC`,
  followers: Prisma.sql`"followers" DESC, "createdAt" DESC`,
  likes: Prisma.sql`"likes" DESC, "createdAt" DESC`,
  paid: Prisma.sql`"paidKobo" DESC, "createdAt" DESC`,
  credits: Prisma.sql`"creditBalance" DESC, "createdAt" DESC`,
};

export interface UserInsight {
  id: string;
  email: string;
  username: string;
  displayName: string;
  role: 'VIEWER' | 'CREATOR' | 'MODERATOR' | 'ADMIN';
  premiumTier: 'FREE' | 'VIEWER' | 'CREATOR';
  createdAt: Date;
  followers: number;
  likes: number;
  videos: number;
  creditBalance: number;
  purchases: number;
  creditsBought: number;
  paidKobo: number;
  /** Purchases whose size matches no pack on sale, so their price is unknown and left out of `paidKobo`. */
  unpricedPurchases: number;
  lastPurchaseAt: Date | null;
  subscriptionTier: string | null;
  subscriptionStatus: string | null;
}

/**
 * Sends the finished text and its values, not a composed query. In the web app a `Prisma.sql` object comes from a second
 * copy of the Prisma library, and the app's wrapped client (packages/database/index.ts) then loses its SQL. Tests do not
 * load two copies, so they pass either way. "Unsafe" is only the method's name: everything a person typed stays a
 * numbered parameter, never part of the text.
 */
const ask = <T>(prisma: PrismaClient, query: Prisma.Sql) => prisma.$queryRawUnsafe<T[]>(query.text, ...query.values);

/** Everyone matching the filters, one row each, as a query to select from. */
function matching(filters: UserInsightFilters, userId?: string): Prisma.Sql {
  const price = Prisma.sql`CASE "amount" ${Prisma.join(CREDIT_PACKAGES.map((pack) => Prisma.sql`WHEN ${pack.credits}::int THEN ${pack.amountKobo}::int`), ' ')} END`;
  const where = [userId ? Prisma.sql`"id" = ${userId}` : Prisma.sql`TRUE`];
  if (filters.search) {
    // `strpos`, not LIKE: a % or _ in the search is an ordinary character.
    const text = filters.search.toLowerCase();
    where.push(Prisma.sql`(strpos(lower("email"), ${text}) > 0 OR strpos(lower("username"), ${text}) > 0 OR strpos(lower("displayName"), ${text}) > 0)`);
  }
  if (filters.role) where.push(Prisma.sql`"role" = ${filters.role}`);
  if (filters.tier) where.push(Prisma.sql`"premiumTier" = ${filters.tier}`);
  if (filters.joinedFrom) where.push(Prisma.sql`"createdAt" >= ${filters.joinedFrom}::date`);
  if (filters.joinedTo) where.push(Prisma.sql`"createdAt" < ${filters.joinedTo}::date + 1`);
  if (filters.minFollowers) where.push(Prisma.sql`"followers" >= ${filters.minFollowers}::int`);
  if (filters.minLikes) where.push(Prisma.sql`"likes" >= ${filters.minLikes}::int`);
  if (filters.paid === 'credits') where.push(Prisma.sql`"purchases" > 0`);
  if (filters.paid === 'subscription') where.push(Prisma.sql`"subscriptionStatus" IS NOT NULL`);
  if (filters.paid === 'nothing') where.push(Prisma.sql`"purchases" = 0 AND "subscriptionStatus" IS NULL`);

  return Prisma.sql`
    SELECT * FROM (
      SELECT
        u."id", u."email", u."username", u."displayName", u."role"::text AS "role", u."premiumTier"::text AS "premiumTier",
        u."createdAt", u."followerCount" AS "followers",
        COALESCE(v."likes", 0)::float8 AS "likes", COALESCE(v."videos", 0)::int AS "videos",
        COALESCE(b."balance", 0) AS "creditBalance",
        COALESCE(p."purchases", 0)::int AS "purchases", COALESCE(p."creditsBought", 0)::float8 AS "creditsBought",
        COALESCE(p."paidKobo", 0)::float8 AS "paidKobo", COALESCE(p."unpricedPurchases", 0)::int AS "unpricedPurchases",
        p."lastPurchaseAt", s."tier" AS "subscriptionTier", s."status" AS "subscriptionStatus"
      FROM "users" u
      LEFT JOIN "credit_balances" b ON b."userId" = u."id"
      LEFT JOIN (
        SELECT "creatorId", SUM("likeCount") AS "likes", COUNT(*) AS "videos" FROM "videos" GROUP BY "creatorId"
      ) v ON v."creatorId" = u."id"
      LEFT JOIN (
        SELECT "userId", COUNT(*) AS "purchases", SUM("amount") AS "creditsBought", SUM(${price}) AS "paidKobo",
          COUNT(*) FILTER (WHERE ${price} IS NULL) AS "unpricedPurchases", MAX("createdAt") AS "lastPurchaseAt"
        FROM "credit_transactions" WHERE "type" = 'PURCHASE' GROUP BY "userId"
      ) p ON p."userId" = u."id"
      LEFT JOIN (
        SELECT DISTINCT ON ("userId") "userId", "tier"::text AS "tier", "status"
        FROM "subscriptions" ORDER BY "userId", "currentPeriodEnd" DESC, "id"
      ) s ON s."userId" = u."id"
    ) people
    WHERE ${Prisma.join(where, ' AND ')}`;
}

const rows = (prisma: PrismaClient, filters: UserInsightFilters, take: number, skip: number) =>
  ask<UserInsight>(prisma, Prisma.sql`${matching(filters)} ORDER BY ${ORDER[filters.sort]}, "id" LIMIT ${take}::int OFFSET ${skip}::int`);

export async function listUserInsights(prisma: PrismaClient, filters: UserInsightFilters, page: number, pageSize: number) {
  const [users, [totals]] = await Promise.all([
    rows(prisma, filters, pageSize, (page - 1) * pageSize),
    ask<{ total: number; paidKobo: number; payers: number; unpricedPurchases: number }>(prisma, Prisma.sql`
      SELECT COUNT(*)::int AS "total", COALESCE(SUM("paidKobo"), 0)::float8 AS "paidKobo",
        (COUNT(*) FILTER (WHERE "purchases" > 0))::int AS "payers", COALESCE(SUM("unpricedPurchases"), 0)::int AS "unpricedPurchases"
      FROM (${matching(filters)}) everyone`),
  ]);
  return { users, ...totals!, page, pageSize, totalPages: Math.ceil(totals!.total / pageSize) };
}

export async function getUserInsight(prisma: PrismaClient, userId: string): Promise<UserInsight | null> {
  const [user] = await ask<UserInsight>(prisma, matching({ sort: 'newest' }, userId));
  return user ?? null;
}

/** One spreadsheet cell. Names are typed by users, so one that a spreadsheet would run as a formula is made plain text. */
export function csvCell(value: string | number | null): string {
  if (value === null) return '';
  const text = typeof value === 'string' && /^\s*[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
  return /["\n\r,]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const COLUMNS: Array<[string, (user: UserInsight) => string | number | null]> = [
  ['Username', (user) => user.username],
  ['Name', (user) => user.displayName],
  ['Email', (user) => user.email],
  ['Role', (user) => user.role],
  ['Plan', (user) => user.premiumTier],
  ['Joined (UTC)', (user) => user.createdAt.toISOString().slice(0, 10)],
  ['Followers', (user) => user.followers],
  ['Likes received', (user) => user.likes],
  ['Videos', (user) => user.videos],
  ['Credit balance', (user) => user.creditBalance],
  ['Credit purchases', (user) => user.purchases],
  ['Credits bought', (user) => user.creditsBought],
  ['Paid for credits (NGN, at current pack prices)', (user) => (user.paidKobo / 100).toFixed(2)],
  ['Purchases with unknown price', (user) => user.unpricedPurchases],
  ['Last purchase (UTC)', (user) => user.lastPurchaseAt?.toISOString().slice(0, 10) ?? null],
  ['Subscription', (user) => user.subscriptionTier],
  ['Subscription status', (user) => user.subscriptionStatus],
];

export async function exportUserInsights(prisma: PrismaClient, filters: UserInsightFilters) {
  const found = await rows(prisma, filters, EXPORT_LIMIT + 1, 0);
  const users = found.slice(0, EXPORT_LIMIT);
  const lines = [COLUMNS.map(([title]) => csvCell(title)), ...users.map((user) => COLUMNS.map(([, read]) => csvCell(read(user))))];
  // The mark at the start makes Excel read names with accents correctly.
  return { csv: `\uFEFF${lines.map((line) => line.join(',')).join('\r\n')}\r\n`, count: users.length, truncated: found.length > EXPORT_LIMIT };
}
