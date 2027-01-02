/**
 * Personal uploads: a person's own photos and voice recordings.
 *
 * They live in a bucket with no public address (`R2_PRIVATE_BUCKET_NAME`). Signing links to the
 * ordinary bucket would protect nothing, because its plain address opens every file for anyone.
 *
 * What the app stores and passes around is a reference (`raiv-private:///<key>`), which opens
 * nothing by itself. Code that hands the file to a provider calls `openPrivateMedia` at that
 * moment and gets a link that stops working after PRIVATE_LINK_SECONDS.
 */

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getR2Client } from './r2';

const PREFIX = 'raiv-private:///';

/** Long enough for a provider's queue to fetch the file, short enough that a leaked link goes dead. */
export const PRIVATE_LINK_SECONDS = 2 * 60 * 60;
const UPLOAD_LINK_SECONDS = 15 * 60;
/** Largest photo or recording for Avatar and AI Studio. */
export const MAX_PERSONAL_UPLOAD_BYTES = 10 * 1024 * 1024;

export class PrivateStorageNotConfiguredError extends Error {
  constructor() {
    super('Private storage for photos and recordings is not set up, so nothing was uploaded.');
    this.name = 'PrivateStorageNotConfiguredError';
  }
}

/** Null unless there is a private bucket that is genuinely separate from the public one. */
export function privateBucketName(): string | null {
  const bucket = process.env.R2_PRIVATE_BUCKET_NAME;
  if (!bucket || !process.env.R2_ENDPOINT || bucket === process.env.R2_BUCKET_NAME) return null;
  return bucket;
}

function requirePrivateBucket(): string {
  const bucket = privateBucketName();
  // Never fall back to the public bucket: the upload would look private and not be.
  if (!bucket) throw new PrivateStorageNotConfiguredError();
  return bucket;
}

export const privateRef = (key: string): string => `${PREFIX}${key}`;

/** The storage key inside a private reference, or null for an ordinary web address. */
export function privateKeyOf(value: string | null | undefined): string | null {
  return value?.toLowerCase().startsWith(PREFIX) ? value.slice(PREFIX.length) : null;
}

/** A link to upload one file, and the reference to store for it. */
export async function createPrivateUpload(key: string, contentType: string): Promise<{ uploadUrl: string; ref: string }> {
  const Bucket = requirePrivateBucket();
  const uploadUrl = await getSignedUrl(
    getR2Client(),
    new PutObjectCommand({ Bucket, Key: key, ContentType: contentType }),
    { expiresIn: UPLOAD_LINK_SECONDS },
  );
  return { uploadUrl, ref: privateRef(key) };
}

/** Puts a finished file made on the server into private storage. Read from disk as it is sent. */
export async function savePrivateFile(key: string, file: string, contentType = 'video/mp4'): Promise<void> {
  const Bucket = requirePrivateBucket();
  const { size } = await stat(file);
  await getR2Client().send(new PutObjectCommand({
    Bucket, Key: key, Body: createReadStream(file), ContentLength: size, ContentType: contentType,
  }));
}

/**
 * Turns a private reference into a short-lived link; an ordinary address passes through unchanged.
 * Check who owns the reference first (`ownsPersonalUpload`) when it came from a request.
 */
export async function openPrivateMedia<T extends string | null | undefined>(value: T, expiresIn = PRIVATE_LINK_SECONDS): Promise<T> {
  const key = privateKeyOf(value);
  if (key === null) return value;
  return await getSignedUrl(
    getR2Client(),
    new GetObjectCommand({ Bucket: requirePrivateBucket(), Key: key }),
    { expiresIn },
  ) as T;
}

/**
 * Checks the file that actually arrived. The size given when asking for an upload link is only a
 * claim, and signing it into the link breaks browser uploads. An oversized file is deleted.
 */
export async function checkPersonalUpload(value: string | null | undefined): Promise<'ok' | 'missing' | 'too-large'> {
  const Key = privateKeyOf(value);
  if (Key === null) return 'ok';
  const object = { Bucket: requirePrivateBucket(), Key };
  let size: number | undefined;
  try {
    size = (await getR2Client().send(new HeadObjectCommand(object))).ContentLength;
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return 'missing';
    throw error;
  }
  if (!size) return 'missing';
  if (size <= MAX_PERSONAL_UPLOAD_BYTES) return 'ok';
  await getR2Client().send(new DeleteObjectCommand(object)).catch((error) => {
    console.warn('[private-media] could not delete an oversized upload:', error instanceof Error ? error.name : 'unknown');
  });
  return 'too-large';
}

const PERSONAL_FOLDERS = ['avatar-audio', 'generation-pictures'] as const;

export const personalUploadKey = (folder: (typeof PERSONAL_FOLDERS)[number], userId: string, file: string): string =>
  `${folder}/${userId}/${file}`;

/** True for ordinary addresses, and for private references inside this person's own folders. */
export function ownsPersonalUpload(value: string | null | undefined, userId: string): boolean {
  const key = privateKeyOf(value);
  if (key === null) return true;
  return !key.includes('..') && PERSONAL_FOLDERS.some((folder) => key.startsWith(`${folder}/${userId}/`));
}

/** Deletes one file. Deleting a file that is already gone succeeds. */
export async function deletePersonalUpload(ref: string): Promise<void> {
  const Key = privateKeyOf(ref);
  if (!Key) throw new Error('Not a private upload.');
  await getR2Client().send(new DeleteObjectCommand({ Bucket: requirePrivateBucket(), Key }));
}

/**
 * Deletes every photo and recording in this person's own folders and returns how many there were.
 * The public bucket is included because files uploaded before the private one existed may still be
 * there, and moving them later would bring back something the person deleted.
 */
export async function deleteAllPersonalUploads(userId: string): Promise<number> {
  const client = getR2Client();
  const buckets = [requirePrivateBucket(), process.env.R2_BUCKET_NAME].filter((bucket): bucket is string => Boolean(bucket));
  const deleted = new Set<string>();
  for (const Bucket of buckets) {
    for (const folder of PERSONAL_FOLDERS) {
      let ContinuationToken: string | undefined;
      do {
        const page = await client.send(new ListObjectsV2Command({ Bucket, Prefix: `${folder}/${userId}/`, ContinuationToken }));
        for (const { Key } of page.Contents ?? []) {
          if (!Key) continue;
          await client.send(new DeleteObjectCommand({ Bucket, Key }));
          deleted.add(Key);
        }
        ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (ContinuationToken);
    }
  }
  return deleted.size;
}

export const projectSourceFolder = (projectId: string): string => `creative-projects/${projectId}/sources/`;

/** Keys that belong in the private bucket. Used to move files uploaded before it existed. */
export function isPersonalUploadKey(key: string): boolean {
  return PERSONAL_FOLDERS.some((folder) => key.startsWith(`${folder}/`)) || /^creative-projects\/[^/]+\/sources\//.test(key);
}
