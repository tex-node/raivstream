/**
 * Ops script: move photos and recordings uploaded before private storage existed.
 *
 * Until this has run, the plain addresses of those older files still open for anyone.
 *
 *   pnpm exec tsx scripts/move-personal-uploads.ts                          # count only, changes nothing
 *   pnpm exec tsx scripts/move-personal-uploads.ts --apply                  # copy, then point the database at the copies
 *   pnpm exec tsx scripts/move-personal-uploads.ts --apply --delete-public  # also delete the public originals
 *
 * Run it with no films rendering. Deleting cannot be undone: run --apply first, check that an older
 * film still opens, then delete. Afterwards purge the CDN cache, which can keep serving old copies.
 */

import { CopyObjectCommand, DeleteObjectCommand, HeadObjectCommand, ListObjectsV2Command } from '../packages/api/node_modules/@aws-sdk/client-s3';
import { prisma } from '../packages/database/index';
import { getR2Client } from '../packages/api/src/lib/r2';
import { privateBucketName } from '../packages/api/src/lib/privateMedia';
import { copyPersonalUploads, rewritePersonalUrls, type UploadStore } from '../packages/api/src/lib/personalUploadMigration';

/** Every column that can hold the address of a personal upload. */
const COLUMNS = [
  ['generationJob', ['seedImageUrl', 'audioUrl']],
  ['creativeBrief', ['attachments']],
  ['creativeProductionPlan', ['plan', 'preview']],
  ['creativeVersion', ['snapshot']],
  ['creativeProductionRun', ['contextSnapshot']],
] as const;

const PAGE = 200;

async function rewriteDatabase(publicBase: string, moved: ReadonlySet<string>, apply: boolean): Promise<number> {
  let changed = 0;
  for (const [model, columns] of COLUMNS) {
    const table = (prisma as unknown as Record<string, any>)[model];
    let cursor: string | undefined;
    for (;;) {
      const rows: Array<Record<string, unknown> & { id: string }> = await table.findMany({
        take: PAGE,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        orderBy: { id: 'asc' },
        select: Object.fromEntries(['id', ...columns].map((name) => [name, true])),
      });
      for (const row of rows) {
        const data: Record<string, unknown> = {};
        for (const column of columns) {
          if (row[column] == null) continue;
          const next = rewritePersonalUrls(row[column], publicBase, moved);
          if (JSON.stringify(next) !== JSON.stringify(row[column])) data[column] = next;
        }
        if (Object.keys(data).length === 0) continue;
        changed += 1;
        if (apply) await table.update({ where: { id: row.id }, data });
      }
      if (rows.length < PAGE) break;
      cursor = rows[rows.length - 1]!.id;
    }
  }
  return changed;
}

async function main() {
  const apply = process.argv.includes('--apply');
  const deletePublic = process.argv.includes('--delete-public');
  if (deletePublic && !apply) throw new Error('--delete-public only works together with --apply.');

  const publicBucket = process.env.R2_BUCKET_NAME;
  const publicBase = process.env.R2_PUBLIC_URL;
  const privateBucket = privateBucketName();
  if (!publicBucket || !publicBase) throw new Error('R2_BUCKET_NAME and R2_PUBLIC_URL must be set.');
  if (!privateBucket) throw new Error('R2_PRIVATE_BUCKET_NAME must be set, and must not be the public bucket.');

  const client = getR2Client();
  const store: UploadStore = {
    listPublic: async () => {
      const found: Array<{ key: string; size: number }> = [];
      for (const Prefix of ['avatar-audio/', 'generation-pictures/', 'creative-projects/']) {
        let ContinuationToken: string | undefined;
        do {
          const page = await client.send(new ListObjectsV2Command({ Bucket: publicBucket, Prefix, ContinuationToken }));
          for (const object of page.Contents ?? []) if (object.Key) found.push({ key: object.Key, size: object.Size ?? 0 });
          ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
        } while (ContinuationToken);
      }
      return found;
    },
    privateSize: async (Key) => {
      try {
        return (await client.send(new HeadObjectCommand({ Bucket: privateBucket, Key }))).ContentLength ?? null;
      } catch (error) {
        if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
        throw error;
      }
    },
    copyToPrivate: async (Key) => {
      await client.send(new CopyObjectCommand({ Bucket: privateBucket, Key, CopySource: `${publicBucket}/${encodeURIComponent(Key)}` }));
    },
    deletePublic: async (Key) => {
      await client.send(new DeleteObjectCommand({ Bucket: publicBucket, Key }));
    },
  };

  const { found, moved, failed } = await copyPersonalUploads(store, apply);
  console.log(`[personal-uploads] ${found} personal file(s) in the public bucket, ${moved.size} with a confirmed private copy.`);

  const rows = await rewriteDatabase(publicBase, moved, apply);
  console.log(`[personal-uploads] ${rows} database row(s) ${apply ? 'now use' : 'would use'} the private copies.`);

  if (failed.length > 0) {
    console.error(`[personal-uploads] ${failed.length} file(s) could not be copied and are unchanged. Nothing was deleted.`);
    process.exitCode = 1;
    return;
  }
  if (deletePublic) {
    for (const key of moved) await store.deletePublic(key);
    console.log(`[personal-uploads] Deleted ${moved.size} public original(s). Purge the CDN cache now.`);
  } else if (!apply) {
    console.log('[personal-uploads] Nothing was changed. Run again with --apply to copy the files.');
  } else {
    console.log('[personal-uploads] The public originals are still there. Check an older film, then add --delete-public.');
  }
}

main()
  .catch((error) => {
    console.error('[personal-uploads]', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
