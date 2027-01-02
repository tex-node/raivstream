import type { PrismaClient } from '@raivstream/database';

/**
 * Which of these clips were made, or partly made, with AI.
 *
 * Anything made in Raivstream counts. The only exceptions are a file the person uploaded and an edit
 * known to hold nothing else, so a new kind of video is labelled until someone decides otherwise.
 * Publishing an AI film makes a Video row with no uploaded file, which is how it is told apart.
 */
export async function findAiSources(prisma: PrismaClient, userId: string, sources: string[]): Promise<Set<string>> {
  const ids = (kind: string) => sources.filter((source) => source.startsWith(`${kind}:`)).map((source) => source.slice(kind.length + 1));
  const [uploads, edits] = await Promise.all([
    prisma.video.findMany({
      where: { id: { in: ids('upload') }, creatorId: userId, rawVideoUrl: { not: null }, generationJob: { is: null } },
      select: { id: true },
    }),
    prisma.clipEditExport.findMany({ where: { id: { in: ids('edit') }, userId, madeWithAi: false }, select: { id: true } }),
  ]);
  const filmed = new Set([...uploads.map(({ id }) => `upload:${id}`), ...edits.map(({ id }) => `edit:${id}`)]);
  return new Set(sources.filter((source) => !filmed.has(source)));
}
