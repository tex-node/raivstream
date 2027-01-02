/**
 * Saving and exporting clip edits.
 *
 * An edit stores only which of the person's own videos to use, where to trim them and what to write.
 * It never holds, changes or deletes a source video. Exports go to private storage, and the exact
 * clips are copied onto the export so later changes to the edit do not alter a video being made.
 */

import { TRPCError } from '@trpc/server';
import type { PrismaClient } from '@raivstream/database';
import { findAcademyVideo } from '../academyVideos';
import { EXPORT_STUCK_THRESHOLD_MS } from '../ffmpegSafety';
import { deletePersonalUpload, privateBucketName, privateRef, savePrivateFile } from '../privateMedia';
import { moderatePrompt, moderationRejectMessage } from '../promptModeration';
import { findAiSources } from './aiSources';
import { guideClips, guideLabel, guideProblems, type Guide } from './guide';
import { ClipExportError, renderClipEdit, type ClipRenderDeps } from './render';
import { CLIP_LIMITS, editFingerprint, textToCheck, type ClipShape, type EditClip } from './rules';

const DAY_MS = 24 * 60 * 60 * 1000;
const FAILED = 'The video could not be made. Your clips are safe. Please try again.';

type Enqueue = (exportId: string) => Promise<unknown>;
type Edit = { title: string; shape: ClipShape; clips: EditClip[]; guide?: Guide };

const isWorking = (row: { status: string; updatedAt: Date }) =>
  (row.status === 'PENDING' || row.status === 'GENERATING') && row.updatedAt.getTime() > Date.now() - EXPORT_STUCK_THRESHOLD_MS;

const notFound = () => new TRPCError({ code: 'NOT_FOUND', message: 'That video edit was not found.' });

async function ownEdit(prisma: PrismaClient, userId: string, id: string) {
  const edit = await prisma.clipEdit.findFirst({ where: { id, userId } });
  if (!edit) throw notFound();
  return edit;
}

async function assertOwnClips(prisma: PrismaClient, userId: string, clips: EditClip[]): Promise<void> {
  const sources = [...new Set(clips.map((clip) => clip.source))];
  const found = await Promise.all(sources.map((source) => findAcademyVideo(prisma, userId, source)));
  const missing = clips.findIndex((clip) => !found[sources.indexOf(clip.source)]);
  if (missing >= 0) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: `Clip ${missing + 1} is not one of your finished videos. It may have been deleted.` });
  }
}

export async function saveClipEdit(prisma: PrismaClient, userId: string, input: Edit & { id?: string }): Promise<{ id: string }> {
  const { id, ...edit } = input;
  const before = id ? await ownEdit(prisma, userId, id) : null;
  // The clip editor must not change a guided video, whose clips and label come from its answers.
  if (before && Boolean(before.guide) !== Boolean(edit.guide)) throw notFound();
  if (!before && await prisma.clipEdit.count({ where: { userId } }) >= CLIP_LIMITS.maxEdits) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: `You can keep ${CLIP_LIMITS.maxEdits} edits. Delete one first.` });
  }
  await assertOwnClips(prisma, userId, edit.clips);

  const text = textToCheck(edit);
  if (!before || text !== textToCheck({ title: before.title, clips: before.clips as unknown as EditClip[], guide: before.guide as unknown as Guide | null })) {
    const moderation = await moderatePrompt(text);
    if (!moderation.allowed) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: moderationRejectMessage(moderation, 'The name or a caption is not allowed.') });
    }
  }
  const data = { ...edit, clips: edit.clips as never, guide: edit.guide as never };
  if (!before) return prisma.clipEdit.create({ data: { ...data, userId }, select: { id: true } });
  await prisma.clipEdit.updateMany({ where: { id: before.id, userId }, data });
  return { id: before.id };
}

/** A guided video is saved as its answers, with the clips worked out from them. It can be saved unfinished. */
export const saveGuidedEdit = (prisma: PrismaClient, userId: string, input: { id?: string; title: string; shape: ClipShape; guide: Guide }) =>
  saveClipEdit(prisma, userId, { ...input, clips: guideClips(input.guide) });

/** Starts a video, or returns the one already made from exactly these clips. */
export async function requestClipExport(prisma: PrismaClient, userId: string, editId: string, enqueue: Enqueue): Promise<{ id: string }> {
  const edit = await ownEdit(prisma, userId, editId);
  const clips = edit.clips as unknown as EditClip[];
  const guide = edit.guide as unknown as Guide | null;
  // A deleted clip must read as missing, so this comes before asking what the clips are made of.
  if (guide) await assertOwnClips(prisma, userId, clips);
  const aiSources = await findAiSources(prisma, userId, clips.map((clip) => clip.source));
  const madeWithAi = aiSources.size > 0 || Boolean(guide?.aiInUploads);
  const problem = guide && guideProblems(guide, (source) => aiSources.has(source))[0];
  if (problem) throw new TRPCError({ code: 'BAD_REQUEST', message: problem });
  const label = guide && guideLabel(guide, madeWithAi);
  const sourceHash = editFingerprint(edit.shape, clips, label);
  const key = { editId_sourceHash: { editId, sourceHash } };
  const existing = await prisma.clipEditExport.findUnique({ where: key });
  if (existing && (existing.status === 'READY' || isWorking(existing))) return { id: existing.id };

  // Checked before any work, and never replaced by the public bucket.
  if (!privateBucketName()) {
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'Private storage is not set up, so the video cannot be exported yet.' });
  }
  if (!guide) await assertOwnClips(prisma, userId, clips);
  const recent = await prisma.clipEditExport.findMany({
    where: { userId, OR: [{ status: { in: ['PENDING', 'GENERATING'] } }, { createdAt: { gt: new Date(Date.now() - DAY_MS) } }] },
    select: { status: true, createdAt: true, updatedAt: true },
  });
  if (recent.some(isWorking)) {
    throw new TRPCError({ code: 'CONFLICT', message: 'Another of your videos is still being made. Try again when it finishes.' });
  }
  if (!existing && recent.filter((row) => row.createdAt.getTime() > Date.now() - DAY_MS).length >= CLIP_LIMITS.maxExportsPerDay) {
    throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: `You can export ${CLIP_LIMITS.maxExportsPerDay} videos a day. Please try again tomorrow.` });
  }

  const row = await prisma.clipEditExport.upsert({
    where: key,
    create: { editId, userId, sourceHash, shape: edit.shape, clips: edit.clips as never, label, madeWithAi },
    update: { status: 'PENDING', errorMessage: null, madeWithAi },
  });
  try {
    await enqueue(row.id);
  } catch (error) {
    console.error('[clip-edit] could not queue an export:', error instanceof Error ? error.message : error);
    await prisma.clipEditExport.update({ where: { id: row.id }, data: { status: 'FAILED', errorMessage: FAILED } });
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: FAILED });
  }
  return { id: row.id };
}

/** Runs in the export worker. Being handed the same export twice is harmless. */
export async function runClipExport(
  prisma: PrismaClient,
  exportId: string,
  deps: ClipRenderDeps & { save?: (key: string, file: string) => Promise<void> } = {},
): Promise<string> {
  const claimed = await prisma.clipEditExport.updateMany({
    where: {
      id: exportId,
      OR: [{ status: 'PENDING' }, { status: 'GENERATING', updatedAt: { lt: new Date(Date.now() - EXPORT_STUCK_THRESHOLD_MS) } }],
    },
    data: { status: 'GENERATING', errorMessage: null },
  });
  if (claimed.count === 0) return 'skipped';
  const row = await prisma.clipEditExport.findUniqueOrThrow({ where: { id: exportId } });

  const fileKey = `clip-edits/${row.userId}/${row.id}.mp4`;
  let data: { status: 'READY' | 'FAILED'; fileRef?: string; durationSeconds?: number; completedAt?: Date; errorMessage?: string | null };
  try {
    const { durationSeconds } = await renderClipEdit(
      { shape: row.shape as ClipShape, clips: row.clips as unknown as EditClip[], label: row.label },
      // Looked up again as this person's own, so a clip deleted or rejected since is not used.
      async (source) => (await findAcademyVideo(prisma, row.userId, source))?.url ?? null,
      (file) => (deps.save ?? savePrivateFile)(fileKey, file),
      deps,
    );
    data = { status: 'READY', fileRef: privateRef(fileKey), durationSeconds, completedAt: new Date(), errorMessage: null };
  } catch (error) {
    // The details can hold file names and addresses, so they stay in the server log.
    if (!(error instanceof ClipExportError)) console.error(`[clip-edit] export ${row.id} failed:`, error instanceof Error ? error.message : error);
    data = { status: 'FAILED', errorMessage: error instanceof ClipExportError ? error.message : FAILED };
  }
  await prisma.clipEditExport.update({ where: { id: row.id }, data });
  return data.status;
}

/** After a restart: exports that were waiting or half made go back in the queue. */
export async function sweepStuckClipExports(prisma: PrismaClient, enqueue: Enqueue): Promise<number> {
  const stuck = await prisma.clipEditExport.findMany({
    where: { status: { in: ['PENDING', 'GENERATING'] }, updatedAt: { lt: new Date(Date.now() - EXPORT_STUCK_THRESHOLD_MS) } },
    select: { id: true },
  });
  for (const { id } of stuck) {
    await prisma.clipEditExport.update({ where: { id }, data: { status: 'PENDING' } });
    await enqueue(id);
  }
  return stuck.length;
}

/** Deletes the edit and the videos exported from it. Files go first, so a failure can be tried again. */
export async function deleteClipEdit(
  prisma: PrismaClient,
  userId: string,
  id: string,
  deleteFile: (ref: string) => Promise<void> = deletePersonalUpload,
): Promise<void> {
  const edit = await ownEdit(prisma, userId, id);
  const made = await prisma.clipEditExport.findMany({ where: { editId: edit.id } });
  if (made.some(isWorking)) {
    throw new TRPCError({ code: 'CONFLICT', message: 'This video is still being made. Nothing was deleted. Try again when it finishes.' });
  }
  try {
    for (const { fileRef } of made) if (fileRef) await deleteFile(fileRef);
  } catch (error) {
    console.error('[clip-edit] could not delete a file:', error instanceof Error ? error.name : 'unknown');
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'The video could not be deleted. Please try again.' });
  }
  await prisma.clipEdit.deleteMany({ where: { id: edit.id, userId } });
}
