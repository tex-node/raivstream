/** The clip editor: join, trim and caption your own videos. Signed-in people only, and never on the kids site. */

import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import type { PrismaClient } from '@raivstream/database';
import { creativeProcedure, router } from '../trpc';
import { findAcademyVideo, listAcademyVideos, type AcademyVideo } from '../lib/academyVideos';
import { openPrivateMedia } from '../lib/privateMedia';
import { findAiSources } from '../lib/clipEdit/aiSources';
import type { Guide } from '../lib/clipEdit/guide';
import { CLIP_LIMITS, editSchema, guidedEditSchema, type EditClip } from '../lib/clipEdit/rules';
import { deleteClipEdit, requestClipExport, saveClipEdit, saveGuidedEdit } from '../lib/clipEdit/service';

const idSchema = z.object({ id: z.string().min(1).max(64) });

/** Videos as the editor shows them. AI Studio clips are normally titled with their prompt, which has no place here. */
async function forEditor(prisma: PrismaClient, userId: string, videos: AcademyVideo[]) {
  const ai = await findAiSources(prisma, userId, videos.map((video) => video.ref));
  return videos.map((video) => ({ ...shown(video), madeWithAi: ai.has(video.ref) }));
}
const shown = ({ ref, title, madeIn, url, thumbnailUrl, createdAt }: AcademyVideo) => ({
  source: ref,
  title: ref.startsWith('generated:') && madeIn === 'AI Studio' ? 'AI video' : title,
  madeIn,
  url,
  thumbnailUrl,
  createdAt,
});

export const clipEditRouter = router({
  list: creativeProcedure.query(async ({ ctx }) => ({
    limits: CLIP_LIMITS,
    edits: (await ctx.prisma.clipEdit.findMany({
      where: { userId: ctx.user.id },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, title: true, updatedAt: true, guide: true },
    })).map(({ guide, ...edit }) => ({ ...edit, guided: guide !== null })),
  })),

  /** The person's own finished videos that can be used as clips. */
  clips: creativeProcedure.query(async ({ ctx }) => forEditor(ctx.prisma, ctx.user.id, await listAcademyVideos(ctx.prisma, ctx.user.id))),

  get: creativeProcedure.input(idSchema).query(async ({ ctx, input }) => {
    const edit = await ctx.prisma.clipEdit.findFirst({
      where: { id: input.id, userId: ctx.user.id },
      select: { id: true, title: true, shape: true, clips: true, guide: true },
    });
    if (!edit) throw new TRPCError({ code: 'NOT_FOUND', message: 'That video edit was not found.' });
    const clips = edit.clips as unknown as EditClip[];
    const sources = [...new Set(clips.map((clip) => clip.source))];
    const videos = await Promise.all(sources.map((source) => findAcademyVideo(ctx.prisma, ctx.user.id, source)));
    return {
      ...edit,
      clips,
      guide: edit.guide as unknown as Guide | null,
      videos: await forEditor(ctx.prisma, ctx.user.id, videos.filter((video): video is AcademyVideo => video !== null)),
    };
  }),

  save: creativeProcedure
    .input(editSchema.extend({ id: z.string().max(64).optional() }))
    .mutation(({ ctx, input }) => saveClipEdit(ctx.prisma, ctx.user.id, input)),

  saveGuided: creativeProcedure
    .input(guidedEditSchema.extend({ id: z.string().max(64).optional() }))
    .mutation(({ ctx, input }) => saveGuidedEdit(ctx.prisma, ctx.user.id, input)),

  delete: creativeProcedure.input(idSchema).mutation(async ({ ctx, input }) => {
    await deleteClipEdit(ctx.prisma, ctx.user.id, input.id);
    return { deleted: true };
  }),

  export: creativeProcedure.input(idSchema).mutation(async ({ ctx, input }) => {
    // Loaded here so the queue library never enters the web bundle.
    const { enqueueClipExport } = await import('../lib/jobs');
    return requestClipExport(ctx.prisma, ctx.user.id, input.id, enqueueClipExport);
  }),

  exports: creativeProcedure.input(idSchema).query(async ({ ctx, input }) => {
    const rows = await ctx.prisma.clipEditExport.findMany({
      where: { editId: input.id, userId: ctx.user.id },
      orderBy: { updatedAt: 'desc' },
      take: 10,
    });
    return Promise.all(rows.map(async (row) => ({
      id: row.id,
      status: row.status,
      durationSeconds: row.durationSeconds,
      errorMessage: row.errorMessage,
      label: row.label,
      updatedAt: row.updatedAt,
      url: row.status === 'READY' ? await openPrivateMedia(row.fileRef).catch(() => null) : null,
    })));
  }),
});
