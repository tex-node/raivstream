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

import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getR2Client } from './r2';

const PREFIX = 'raiv-private:///';

/** Long enough for a provider's queue to fetch the file, short enough that a leaked link goes dead. */
export const PRIVATE_LINK_SECONDS = 2 * 60 * 60;
const UPLOAD_LINK_SECONDS = 15 * 60;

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

/**
 * Turns a private reference into a short-lived link; an ordinary address passes through unchanged.
 * Check who owns the reference first (`ownsPersonalUpload`) when it came from a request.
 */
export async function openPrivateMedia<T extends string | null | undefined>(value: T): Promise<T> {
  const key = privateKeyOf(value);
  if (key === null) return value;
  return await getSignedUrl(
    getR2Client(),
    new GetObjectCommand({ Bucket: requirePrivateBucket(), Key: key }),
    { expiresIn: PRIVATE_LINK_SECONDS },
  ) as T;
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

export const projectSourceFolder = (projectId: string): string => `creative-projects/${projectId}/sources/`;

/** Keys that belong in the private bucket. Used to move files uploaded before it existed. */
export function isPersonalUploadKey(key: string): boolean {
  return PERSONAL_FOLDERS.some((folder) => key.startsWith(`${folder}/`)) || /^creative-projects\/[^/]+\/sources\//.test(key);
}
