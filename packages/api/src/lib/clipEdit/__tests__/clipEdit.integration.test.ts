import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@raivstream/database';

/** Real PostgreSQL, the real router and service. Storage, moderation, the queue and FFmpeg are stand-ins. */

const { moderatePrompt, enqueue, deleted, findFile } = vi.hoisted(() => ({
  moderatePrompt: vi.fn(), enqueue: vi.fn(), deleted: [] as string[], findFile: vi.fn(),
}));
vi.mock('../../promptModeration', async (original) => ({ ...await original<object>(), moderatePrompt }));
vi.mock('../../jobs', () => ({ enqueueClipExport: enqueue, STORY_EXPORT_QUEUE: 'export.story' }));
vi.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: async (_c: unknown, command: any) => `https://signed.test/${command.input.Key}?sig=1` }));
vi.mock('@aws-sdk/client-s3', async (original) => ({
  ...await original<object>(),
  S3Client: class { async send(command: any) { deleted.push(`${command.constructor.name}:${command.input.Key}`); return {}; } },
}));

import { appRouter } from '../../../index';
import { handleStoryExportJob } from '../../jobs/exportJob';
import type { Guide } from '../guide';
import { runClipExport, sweepStuckClipExports } from '../service';

const url = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres@localhost:5433/raivstream_phase6d_test';
const db = new PrismaClient({ datasources: { db: { url } } });
let ready = false;
let ada = '';
let bola = '';
const call = (userId: string, isR16 = false) =>
  appRouter.createCaller({ prisma: db, user: { id: userId, role: 'VIEWER' }, isR16, ip: '127.0.0.1' } as any).clipEdit;

const edit = (source: string, over: object = {}) => ({
  title: 'Market day', shape: 'PORTRAIT' as const, clips: [{ source, start: 0, end: 2, caption: 'Fresh today', ...over }],
});
const video = (creatorId: string, over: object = {}) => db.video.create({
  data: { creatorId, title: 'Phone clip', thumbnailUrl: '', duration: 10, status: 'READY', isPublic: false, mp4Url: 'https://cdn.test/raw/a.mp4', rawVideoUrl: 'raw/a.mp4', ...over },
});

/** Pretends each file is ten seconds long, and the finished file exactly as long as its cuts. */
const fakeRender = (made: string[][] = []) => {
  let seconds = 0;
  return {
    fetch: (async (address: string) => { findFile(address); return new Response('video'); }) as unknown as typeof fetch,
    ffmpeg: async (args: string[], expected = 0) => { made.push(args); seconds = expected; },
    probe: async (file: string) => ({ hasAudioStream: true, durationSeconds: file.endsWith('finished.mp4') ? seconds : 10 }),
    captionsReady: async () => true,
    save: vi.fn(async () => {}),
  };
};

beforeAll(async () => {
  ready = await db.$queryRaw`SELECT 1`.then(() => true, () => false);
  if (!ready) console.warn('[clip edit integration] Test database not reachable — all tests will be skipped.');
});
beforeEach(async (context) => {
  if (!ready) return context.skip();
  vi.stubEnv('R2_ENDPOINT', 'https://r2.test');
  vi.stubEnv('R2_BUCKET_NAME', 'public');
  vi.stubEnv('R2_PRIVATE_BUCKET_NAME', 'private');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  moderatePrompt.mockResolvedValue({ allowed: true });
  enqueue.mockResolvedValue('job');
  deleted.length = 0;
  await db.user.deleteMany({ where: { email: { endsWith: '@clip-edit.test' } } });
  [ada, bola] = (await Promise.all(['ada', 'bola'].map((name) => db.user.create({
    data: { email: `${name}@clip-edit.test`, username: `clip_${name}`, displayName: name },
  })))).map((user) => user.id) as [string, string];
});
afterAll(async () => {
  if (ready) await db.user.deleteMany({ where: { email: { endsWith: '@clip-edit.test' } } });
  await db.$disconnect();
  vi.unstubAllEnvs();
});

describe('clip editor', () => {
  it('uses only the person’s own finished videos, when saving, opening and exporting', async () => {
    const mine = await video(ada);
    const theirs = await video(bola);
    await expect(call(ada).save(edit(`upload:${theirs.id}`))).rejects.toThrow('Clip 1 is not one of your finished videos');
    await expect(call(ada).save(edit('https://cdn.test/raw/a.mp4'))).rejects.toThrow('not one of your finished videos');
    const { id } = await call(ada).save(edit(`upload:${mine.id}`));

    for (const attempt of [
      () => call(bola).get({ id }), () => call(bola).export({ id }), () => call(bola).delete({ id }),
      () => call(bola).save({ ...edit(`upload:${theirs.id}`), id }),
    ]) await expect(attempt()).rejects.toThrow('not found');
    expect(await call(bola).exports({ id })).toEqual([]);
    expect((await call(bola).list()).edits).toEqual([]);

    // Rejected after it was saved: gone from the edit, and no export starts.
    await db.video.update({ where: { id: mine.id }, data: { moderationStatus: 'REJECTED' } });
    expect((await call(ada).get({ id })).videos).toEqual([]);
    await expect(call(ada).export({ id })).rejects.toThrow('may have been deleted');
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('is closed on the kids site', async () => {
    const mine = await video(ada);
    const kids = call(ada, true);
    for (const attempt of [() => kids.list(), () => kids.clips(), () => kids.save(edit(`upload:${mine.id}`)), () => kids.export({ id: 'x' }), () => kids.exports({ id: 'x' }), () => kids.get({ id: 'x' }), () => kids.delete({ id: 'x' })]) {
      await expect(attempt()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('checks the words before saving, and only again when they change', async () => {
    const source = `upload:${(await video(ada)).id}`;
    moderatePrompt.mockResolvedValueOnce({ allowed: false, reason: 'Not allowed.' });
    await expect(call(ada).save(edit(source))).rejects.toThrow('Not allowed.');
    expect(await db.clipEdit.count({ where: { userId: ada } })).toBe(0);

    const { id } = await call(ada).save(edit(source));
    expect(moderatePrompt).toHaveBeenLastCalledWith('Market day\nFresh today');
    moderatePrompt.mockClear();
    await call(ada).save({ ...edit(source, { end: 3 }), id });
    expect(moderatePrompt).not.toHaveBeenCalled();
    moderatePrompt.mockResolvedValueOnce({ allowed: false, reason: 'Not allowed.' });
    await expect(call(ada).save({ ...edit(source, { caption: 'bad' }), id })).rejects.toThrow('Not allowed.');
    expect((await call(ada).get({ id })).clips[0]?.caption).toBe('Fresh today');
  });

  it('never shows a prompt or a private reference', async () => {
    await db.generationJob.create({ data: { userId: ada, model: 'WAN_25', prompt: 'SECRET PROMPT', status: 'COMPLETED', outputUrl: 'https://cdn.test/ai.mp4' } as never });
    const [clip] = await call(ada).clips();
    const { id } = await call(ada).save(edit(clip!.source));
    const { id: exportId } = await call(ada).export({ id });
    await runClipExport(db, exportId, fakeRender());
    const shown = JSON.stringify([await call(ada).clips(), await call(ada).get({ id }), await call(ada).exports({ id }), await call(ada).list()]);
    expect(clip!.title).toBe('AI video');
    expect(shown).toContain('https://signed.test/clip-edits/');
    expect(shown).not.toMatch(/SECRET|raiv-private/);
  });

  it('exports to private storage, leaves the original alone, and costs nothing', async () => {
    const mine = await video(ada);
    await db.creditBalance.create({ data: { userId: ada, balance: 500 } });
    const { id } = await call(ada).save(edit(`upload:${mine.id}`, { start: 1, end: 3 }));
    const { id: exportId } = await call(ada).export({ id });
    expect(enqueue).toHaveBeenCalledWith(exportId);
    // Changing the edit now must not change the video already being made.
    await call(ada).save({ ...edit(`upload:${mine.id}`, { start: 5, end: 9 }), id });

    const made: string[][] = [];
    const deps = fakeRender(made);
    expect(await runClipExport(db, exportId, deps)).toBe('READY');
    expect(made[0]).toContain('1.000');
    expect(made[0]![made[0]!.indexOf('-frames:v') + 1]).toBe('60');
    expect(deps.save).toHaveBeenCalledWith(`clip-edits/${ada}/${exportId}.mp4`, expect.stringContaining('finished.mp4'));
    expect(await db.video.findUnique({ where: { id: mine.id } })).toEqual(mine);
    expect(deleted).toEqual([]);
    expect((await db.creditBalance.findUnique({ where: { userId: ada } }))?.balance).toBe(500);
    expect(await db.creditTransaction.count({ where: { userId: ada } })).toBe(0);
    // Being handed the finished job again makes nothing.
    expect(await runClipExport(db, exportId, deps)).toBe('skipped');
  });

  it('reuses the same video, tries a failed one again, and makes one at a time', async () => {
    const source = `upload:${(await video(ada)).id}`;
    const { id } = await call(ada).save(edit(source));
    const first = await call(ada).export({ id });
    expect(await call(ada).export({ id })).toEqual(first);
    const other = await call(ada).save(edit(source, { end: 4 }));
    await expect(call(ada).export({ id: other.id })).rejects.toThrow('still being made');
    expect(enqueue).toHaveBeenCalledTimes(1);

    const broken = { ...fakeRender(), ffmpeg: async () => { throw new Error('/tmp/secret https://cdn.test/raw/a.mp4'); } };
    expect(await runClipExport(db, first.id, broken)).toBe('FAILED');
    expect((await call(ada).exports({ id }))[0]).toMatchObject({ status: 'FAILED', url: null, errorMessage: expect.stringContaining('Your clips are safe') });
    expect(await call(ada).export({ id })).toEqual(first);
    expect(await runClipExport(db, first.id, fakeRender())).toBe('READY');
    expect(await call(ada).export({ id })).toEqual(first);
    expect(enqueue).toHaveBeenCalledTimes(2);
  });

  it('says which clip is the problem, and refuses a video that came out short', async () => {
    const mine = await video(ada);
    const run = async (over: object, deps = {}) => {
      const { id } = await call(ada).save(edit(`upload:${mine.id}`, over));
      const { id: exportId } = await call(ada).export({ id });
      await runClipExport(db, exportId, { ...fakeRender(), ...deps });
      return (await db.clipEditExport.findUniqueOrThrow({ where: { id: exportId } })).errorMessage;
    };
    expect(await run({ start: 8, end: 12 })).toContain('Clip 1 is trimmed past the end');
    expect(await run({}, { probe: async () => { throw new Error('bad file'); } })).toContain('Clip 1 could not be read');
    expect(await run({}, { captionsReady: async () => false })).toContain('Captions cannot be added');
    expect(await run({}, { probe: async (f: string) => ({ hasAudioStream: true, durationSeconds: f.endsWith('finished.mp4') ? 1 : 10 }) })).toContain('could not be made');
  });

  it('will not export without private storage, and a queue failure can be tried again', async () => {
    const { id } = await call(ada).save(edit(`upload:${(await video(ada)).id}`));
    vi.stubEnv('R2_PRIVATE_BUCKET_NAME', 'public');
    await expect(call(ada).export({ id })).rejects.toThrow('Private storage is not set up');
    vi.stubEnv('R2_PRIVATE_BUCKET_NAME', 'private');
    enqueue.mockRejectedValueOnce(new Error('queue down'));
    await expect(call(ada).export({ id })).rejects.toThrow('could not be made');
    await expect(call(ada).export({ id })).resolves.toBeTruthy();
  });

  it('puts exports lost in a restart back in the queue, and the worker runs clip jobs', async () => {
    const { id } = await call(ada).save(edit(`upload:${(await video(ada)).id}`));
    const { id: exportId } = await call(ada).export({ id });
    await db.$executeRaw`UPDATE "clip_edit_exports" SET "status" = 'GENERATING', "updatedAt" = NOW() - INTERVAL '2 days' WHERE "id" = ${exportId}`;
    expect(await sweepStuckClipExports(db, enqueue)).toBe(1);
    expect((await db.clipEditExport.findUniqueOrThrow({ where: { id: exportId } })).status).toBe('PENDING');
    await db.clipEditExport.update({ where: { id: exportId }, data: { status: 'READY' } });
    await expect(handleStoryExportJob(db as never, { clipExportId: exportId })).resolves.toBeUndefined();
  });

  it('deletes the edit and its exports, never the original, and not while one is being made', async () => {
    const mine = await video(ada);
    const { id } = await call(ada).save(edit(`upload:${mine.id}`));
    const { id: exportId } = await call(ada).export({ id });
    await expect(call(ada).delete({ id })).rejects.toThrow('Nothing was deleted');
    await runClipExport(db, exportId, fakeRender());
    await call(ada).delete({ id });
    expect(deleted).toEqual([`DeleteObjectCommand:clip-edits/${ada}/${exportId}.mp4`]);
    expect(await db.clipEditExport.count({ where: { editId: id } })).toBe(0);
    expect(await db.video.findUnique({ where: { id: mine.id } })).toEqual(mine);
  });

  it('offers a finished edit to the Academy and as a clip, through a link that expires', async () => {
    const { id } = await call(ada).save(edit(`upload:${(await video(ada)).id}`));
    const { id: exportId } = await call(ada).export({ id });
    await runClipExport(db, exportId, fakeRender());
    const made = (await call(ada).clips()).find((clip) => clip.source === `edit:${exportId}`);
    expect(made).toMatchObject({ title: 'Market day', madeIn: 'Clip editor', url: expect.stringContaining('sig=1') });
    await expect(call(bola).save(edit(`edit:${exportId}`))).rejects.toThrow('not one of your finished videos');
  });
});

describe('guided UGC video', () => {
  const words = { hook: 'I used to spend more on lunch.', cutaway: '', moment: 'I packed five of these.', proof: 'No leaks.', honest: 'They are not small.', next: 'Size in my caption.' };
  const guide = (source: string, over: Partial<Guide> = {}): Guide => {
    const part = { source, start: 0, end: 2 };
    return { words, clips: { hook: part, cutaway: null, moment: part, proof: part, honest: part, next: part }, captions: true, paid: 'NO', brand: '', usedIt: true, aiInUploads: false, ...over };
  };
  const input = (value: Guide) => ({ title: 'My lunch boxes', shape: 'PORTRAIT' as const, guide: value });
  const filmed = async () => `upload:${(await video(ada)).id}`;
  const aiClip = async () => `generated:${(await db.generationJob.create({ data: { userId: ada, model: 'WAN_25', prompt: 'x', status: 'COMPLETED', outputUrl: 'https://cdn.test/ai.mp4' } as never })).id}`;
  const exported = (id: string) => db.clipEditExport.findFirstOrThrow({ where: { editId: id }, orderBy: { createdAt: 'desc' } });

  it('saves an unfinished video and refuses to make it, naming what is missing', async () => {
    const source = await filmed();
    const empty = { hook: null, cutaway: null, moment: null, proof: null, honest: null, next: null };
    const { id } = await call(ada).saveGuided(input(guide(source, { clips: empty, paid: 'UNANSWERED', usedIt: false })));
    expect((await call(ada).get({ id })).guide?.words.hook).toBe(words.hook);
    await expect(call(ada).export({ id })).rejects.toThrow('Hook: choose a video.');

    for (const [over, message] of [
      [{ words: { ...words, honest: ' ' } }, 'Honest note: write your line.'],
      [{ paid: 'UNANSWERED' }, 'paid or given it free'],
      [{ paid: 'GIFT' }, 'who paid you or gave it'],
      [{ usedIt: false }, 'used it yourself'],
    ] as Array<[Partial<Guide>, string]>) {
      await call(ada).saveGuided({ ...input(guide(source, over)), id });
      await expect(call(ada).export({ id })).rejects.toThrow(message);
    }
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('puts the parts in order with captions, and draws no label when there is nothing to declare', async () => {
    const source = await filmed();
    const { id } = await call(ada).saveGuided(input(guide(source)));
    await call(ada).export({ id });
    const row = await exported(id);
    expect((row.clips as Array<{ caption: string }>).map((clip) => clip.caption)).toEqual([words.hook, words.moment, words.proof, words.honest, words.next]);
    expect(row).toMatchObject({ label: null, madeWithAi: false });
  });

  it('labels AI clips and gifts by itself, and hands the label to the renderer', async () => {
    const source = await filmed();
    const { id } = await call(ada).saveGuided(input(guide(source, { clips: { ...guide(source).clips, cutaway: { source: await aiClip(), start: 0, end: 4 } }, paid: 'GIFT', brand: 'Mama Kitchen' })));
    await call(ada).export({ id });
    const row = await exported(id);
    expect(row).toMatchObject({ label: 'Gift from Mama Kitchen. Includes clips made with AI', madeWithAi: true });
    const made: string[][] = [];
    expect(await runClipExport(db, row.id, fakeRender(made))).toBe('READY');
    expect(made.slice(0, 6).every((args) => args.join(' ').includes('label-0.txt'))).toBe(true);
    expect((await call(ada).exports({ id }))[0]).toMatchObject({ label: row.label });
    // A label that cannot be drawn stops the video.
    await call(ada).saveGuided({ ...input(guide(source, { captions: false, aiInUploads: true })), id });
    const { id: second } = await call(ada).export({ id });
    await runClipExport(db, second, { ...fakeRender(), captionsReady: async () => false });
    expect((await db.clipEditExport.findUniqueOrThrow({ where: { id: second } })).errorMessage).toContain('label cannot be added');
  });

  it('never accepts AI as proof, including a published AI film and an edit that holds an AI clip', async () => {
    const source = await filmed();
    const ai = await aiClip();
    const film = `upload:${(await video(ada, { rawVideoUrl: null })).id}`;
    const { id: editId } = await call(ada).save(edit(ai));
    const { id: exportId } = await call(ada).export({ id: editId });
    await runClipExport(db, exportId, fakeRender());
    const list = await call(ada).clips();
    for (const proof of [ai, film, `edit:${exportId}`]) {
      expect(list.find((item) => item.source === proof)?.madeWithAi).toBe(true);
      const { id } = await call(ada).saveGuided(input(guide(source, { clips: { ...guide(source).clips, proof: { source: proof, start: 0, end: 2 } } })));
      await expect(call(ada).export({ id })).rejects.toThrow('not proof');
    }
    expect(list.find((item) => item.source === source)?.madeWithAi).toBe(false);
  });

  it('keeps guided videos out of the clip editor, and other people out of both', async () => {
    const source = await filmed();
    const { id } = await call(ada).saveGuided(input(guide(source, { aiInUploads: true })));
    const plain = await call(ada).save(edit(source));
    // Otherwise the label could be removed by saving the same video as an ordinary edit.
    await expect(call(ada).save({ ...edit(source), id })).rejects.toThrow('not found');
    await expect(call(ada).saveGuided({ ...input(guide(source)), id: plain.id })).rejects.toThrow('not found');
    await expect(call(bola).saveGuided({ ...input(guide(source)), id })).rejects.toThrow('not found');
    await expect(call(bola).saveGuided(input(guide(source)))).rejects.toThrow('not one of your finished videos');
    await expect(call(ada, true).saveGuided(input(guide(source)))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await call(ada).list()).edits.map((item) => [item.id, item.guided]).sort()).toEqual([[id, true], [plain.id, false]].sort());
  });

  it('checks every line and the brand name, even with captions off', async () => {
    const source = await filmed();
    await call(ada).saveGuided(input(guide(source, { captions: false, paid: 'PAID', brand: 'Oriwa' })));
    expect(moderatePrompt).toHaveBeenLastCalledWith(['My lunch boxes', words.hook, words.moment, words.proof, words.honest, words.next, 'Oriwa'].join('\n'));
    moderatePrompt.mockResolvedValueOnce({ allowed: false, reason: 'Not allowed.' });
    await expect(call(ada).saveGuided(input(guide(source, { brand: 'bad' })))).rejects.toThrow('Not allowed.');
  });
});
