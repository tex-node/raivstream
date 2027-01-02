/**
 * Finished videos a student can hand in to the Academy, wherever in Raivstream they were made.
 *
 * A submission stores only a reference ("film:abc"). The video is looked up again each time it is
 * opened, always as the student's own, so a deleted or rejected video stops playing for the teacher.
 */

import { openPrivateMedia } from './privateMedia';
import { MODEL_META, type SupportedModel } from './generators';

export type AcademyVideo = {
  /** What `submitAssignment` takes as `submittedAssetId`. */
  ref: string;
  title: string;
  madeIn: string;
  url: string;
  thumbnailUrl: string | null;
  createdAt: Date;
};

const VIDEO_MODELS = (Object.keys(MODEL_META) as SupportedModel[]).filter((model) => MODEL_META[model].mediaType === 'video');
const FORMAT_NAMES: Record<string, string> = { LANDSCAPE: 'wide', PORTRAIT: 'upright', SQUARE: 'square' };

type Source = {
  table: string;
  where: (userId: string) => Record<string, unknown>;
  select: Record<string, unknown>;
  read: (row: any) => Omit<AcademyVideo, 'ref' | 'createdAt'>;
};

const SOURCES: Record<string, Source> = {
  upload: {
    table: 'video',
    where: (userId) => ({ creatorId: userId, status: 'READY', mp4Url: { not: null }, moderationStatus: { not: 'REJECTED' } }),
    select: { title: true, mp4Url: true, thumbnailUrl: true, generationJob: { select: { id: true } } },
    read: (row) => ({ title: row.title, madeIn: row.generationJob ? 'AI Studio or Avatar' : 'My videos', url: row.mp4Url, thumbnailUrl: row.thumbnailUrl || null }),
  },
  // A published one is already listed under `upload`.
  generated: {
    table: 'generationJob',
    where: (userId) => ({ userId, status: 'COMPLETED', outputUrl: { not: null }, videoId: null, model: { in: VIDEO_MODELS } }),
    select: { model: true, prompt: true, outputUrl: true, thumbnailUrl: true },
    read: (row) => {
      const avatar = row.model === 'VEED_FABRIC';
      return {
        title: avatar ? 'Talking avatar' : (row.prompt?.trim().slice(0, 60) || 'AI video'),
        madeIn: avatar ? 'Avatar' : 'AI Studio',
        url: row.outputUrl,
        thumbnailUrl: row.thumbnailUrl,
      };
    },
  },
  film: {
    table: 'creativeOutput',
    where: (userId) => ({ project: { userId }, status: 'READY', assetUrl: { not: null } }),
    select: { format: true, assetUrl: true, thumbnailUrl: true, project: { select: { title: true } } },
    read: (row) => ({
      title: FORMAT_NAMES[row.format] ? `${row.project.title} (${FORMAT_NAMES[row.format]})` : row.project.title,
      madeIn: 'New film',
      url: row.assetUrl,
      thumbnailUrl: row.thumbnailUrl,
    }),
  },
  story: {
    table: 'storyVideoExport',
    where: (userId) => ({ userId, status: 'READY', assetUrl: { not: null } }),
    select: { assetUrl: true, project: { select: { title: true } } },
    read: (row) => ({ title: row.project.title, madeIn: 'Story Playground', url: row.assetUrl, thumbnailUrl: null }),
  },
  movie: {
    table: 'movieAsset',
    where: (userId) => ({ project: { userId }, status: 'READY', publicUrl: { not: null } }),
    select: { versionNumber: true, publicUrl: true, project: { select: { title: true } } },
    read: (row) => ({ title: `${row.project.title} (movie ${row.versionNumber})`, madeIn: 'Story Playground', url: row.publicUrl, thumbnailUrl: null }),
  },
  edit: {
    table: 'clipEditExport',
    where: (userId) => ({ userId, status: 'READY', fileRef: { not: null } }),
    select: { fileRef: true, edit: { select: { title: true } } },
    read: (row) => ({ title: row.edit.title, madeIn: 'Clip editor', url: row.fileRef, thumbnailUrl: null }),
  },
};

/** Null when a private video cannot be opened, which reads the same as one that is gone. */
async function toVideo(name: string, row: any): Promise<AcademyVideo | null> {
  const video = SOURCES[name]!.read(row);
  const url = await openPrivateMedia(video.url).catch(() => null);
  return url ? { ref: `${name}:${row.id}`, createdAt: row.createdAt, ...video, url } : null;
}

/** The newest finished videos from every source, newest first. */
export async function listAcademyVideos(prisma: any, userId: string, limit = 50): Promise<AcademyVideo[]> {
  const lists = await Promise.all(Object.entries(SOURCES).map(async ([name, source]) => {
    const rows = await prisma[source.table].findMany({
      where: source.where(userId),
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { id: true, createdAt: true, ...source.select },
    });
    return Promise.all(rows.map((row: any) => toVideo(name, row)));
  }));
  return lists.flat().filter((video): video is AcademyVideo => video !== null).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, limit);
}

/** One video, only if it still exists and belongs to `userId`. */
export async function findAcademyVideo(prisma: any, userId: string, ref: string): Promise<AcademyVideo | null> {
  const [name = '', id = ''] = ref.split(':', 2);
  const source = Object.keys(SOURCES).includes(name) ? SOURCES[name]! : null;
  if (!source || !id) return null;
  // Publishing moves an AI video to `upload`, which must not break work already handed in.
  const { videoId, ...where } = source.where(userId);
  if (videoId === null) where.OR = [{ videoId: null }, { video: { moderationStatus: { not: 'REJECTED' } } }];
  const row = await prisma[source.table].findFirst({ where: { ...where, id }, select: { id: true, createdAt: true, ...source.select } });
  return row ? toVideo(name, row) : null;
}
