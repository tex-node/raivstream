/**
 * Long-film pre-flight (10.1, 2026-12-13).
 *
 * The router is the surface that will show a creator what a film of a given length costs before anything is generated, so
 * the assertions are about the boundary: a target outside what chaptered v1 can assemble is refused with a reason, another
 * user's project is not readable, and a valid target returns money and chapters that agree with the planner.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creativeProductionRouter } from '../creative/production';
import { CREDITS_PER_SCENE } from '../../lib/creative/production/longFilm';

const USER = { id: 'user_1', role: 'CREATOR' as const, username: 'creator' };

function fakeDb(project: any) {
  return {
    creativeProject: {
      findFirst: async ({ where }: any) => (project && project.userId === where.userId ? project : null),
    },
  };
}

function callerFor(prisma: any, userId = 'user_1') {
  return creativeProductionRouter.createCaller({ prisma, user: { ...USER, id: userId }, isR16: false, ip: '127.0.0.1' } as never);
}

const PROJECT = { userId: 'user_1', projectType: 'TRANSFORMATION' as const, brief: null, bible: null };

describe('creative.production.longFilmPlan', () => {
  // The preview flag sits behind the master switch, so both are needed for the surface to be reachable at all.
  const originalMaster = process.env.RAIVSTREAM_5_ENABLED;
  const original = process.env.RAIVSTREAM_5_PREVIEW_ENABLED;

  beforeEach(() => {
    process.env.RAIVSTREAM_5_ENABLED = 'true';
    process.env.RAIVSTREAM_5_PREVIEW_ENABLED = 'true';
  });

  afterEach(() => {
    if (originalMaster === undefined) delete process.env.RAIVSTREAM_5_ENABLED;
    else process.env.RAIVSTREAM_5_ENABLED = originalMaster;
    if (original === undefined) delete process.env.RAIVSTREAM_5_PREVIEW_ENABLED;
    else process.env.RAIVSTREAM_5_PREVIEW_ENABLED = original;
  });

  it('plans a 3-minute film and returns its price in credits and naira', async () => {
    const result: any = await callerFor(fakeDb(PROJECT)).longFilmPlan({ projectId: 'p1', targetSeconds: 180 });
    expect(result.sceneCount).toBeGreaterThan(0);
    expect(result.estimatedCredits).toBe(result.sceneCount * CREDITS_PER_SCENE);
    expect(result.estimatedNaira).toBe(result.estimatedCredits);
    expect(result.creditCeiling).toBeGreaterThan(result.estimatedCredits);
  });

  it('returns chapters that tile the runtime', async () => {
    const result: any = await callerFor(fakeDb(PROJECT)).longFilmPlan({ projectId: 'p1', targetSeconds: 180 });
    expect(result.chapters[0].startSeconds).toBe(0);
    expect(result.chapters[result.chapters.length - 1].endSeconds).toBe(result.totalRuntimeSeconds);
  });

  it('refuses a target below the long-film floor with a reason the creator can act on', async () => {
    await expect(callerFor(fakeDb(PROJECT)).longFilmPlan({ projectId: 'p1', targetSeconds: 90 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: expect.stringMatching(/standard plan/),
    });
  });

  it('refuses a target beyond the 30-minute ceiling', async () => {
    await expect(callerFor(fakeDb(PROJECT)).longFilmPlan({ projectId: 'p1', targetSeconds: 1860 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: expect.stringMatching(/up to 30 minutes/),
    });
  });

  it('does not read another user’s project', async () => {
    await expect(callerFor(fakeDb(PROJECT), 'user_2').longFilmPlan({ projectId: 'p1', targetSeconds: 180 })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses to start a film that has no approved script', async () => {
    await expect(callerFor(fakeDb(PROJECT)).startLongFilm({ projectId: 'p1', scriptVersion: 1 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: expect.stringMatching(/approve the script/i),
    });
  });

  it('refuses the old way of starting, by length alone', async () => {
    await expect(callerFor(fakeDb(PROJECT)).startLongFilm({ projectId: 'p1', targetSeconds: 180 } as never)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('does not start, read, write, edit or approve for another user', async () => {
    const stranger = callerFor(fakeDb(PROJECT), 'user_2');
    const refused = { code: 'NOT_FOUND' };
    await expect(stranger.startLongFilm({ projectId: 'p1', scriptVersion: 1 })).rejects.toMatchObject(refused);
    await expect(stranger.longFilmScript({ projectId: 'p1' })).rejects.toMatchObject(refused);
    await expect(stranger.writeLongFilmScript({ projectId: 'p1', targetSeconds: 180 })).rejects.toMatchObject(refused);
    await expect(stranger.editLongFilmScene({ projectId: 'p1', version: 1, sceneIndex: 0, title: 't', happens: 'h', narration: '' })).rejects.toMatchObject(refused);
    await expect(stranger.approveLongFilmScript({ projectId: 'p1', version: 1, credits: 1 })).rejects.toMatchObject(refused);
  });

  it('is closed on the kids site', async () => {
    const kids = creativeProductionRouter.createCaller({ prisma: fakeDb(PROJECT), user: USER, isR16: true, ip: '127.0.0.1' } as never);
    await expect(kids.longFilmScript({ projectId: 'p1' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(kids.writeLongFilmScript({ projectId: 'p1', targetSeconds: 180 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('is disabled when the preview flag is off', async () => {
    delete process.env.RAIVSTREAM_5_PREVIEW_ENABLED;
    await expect(callerFor(fakeDb(PROJECT)).longFilmPlan({ projectId: 'p1', targetSeconds: 180 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
