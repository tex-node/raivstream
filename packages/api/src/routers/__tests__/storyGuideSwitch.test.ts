import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { carriedCliffhanger } from '../../lib/homer/storyGuideService';
import { storyGuideRouter } from '../storyGuide';

/** The story guide's switch: off unless it is exactly 'true', and enforced by the server for every procedure. */

const SWITCH = 'RAIVSTREAM_5_STORY_GUIDE_ENABLED';
const findMany = vi.fn();
const findFirst = vi.fn();
const updateMany = vi.fn();
const prisma = { storyGuideSuggestion: { findMany, findFirst, updateMany } };

const caller = (isR16 = false) => storyGuideRouter.createCaller({
  prisma, userId: 'u1', isR16,
  user: { id: 'u1', email: '', username: 'u1', displayName: 'U', avatarUrl: null, role: 'CREATOR', premiumTier: 'FREE', verified: false, followerCount: 0, followingCount: 0, totalViews: 0, totalLikes: 0 },
} as never);
type Caller = ReturnType<typeof caller>;

const CALLS: Record<string, (c: Caller) => Promise<unknown>> = {
  state: (c) => c.state({}),
  suggest: (c) => c.suggest({ kind: 'IDEA' }),
  accept: (c) => c.accept({ id: 'x' }),
  reject: (c) => c.reject({ id: 'x' }),
  undo: (c) => c.undo({ id: 'x' }),
  leaning: (c) => c.leaning(),
  resetLeaning: (c) => c.resetLeaning(),
  addStoryline: (c) => c.addStoryline({ seriesId: 's', storyline: 'Who wrote the letter?' }),
};
const codeOf = (call: Promise<unknown>) => call.then(() => 'ok', (error) => error.code ?? String(error));

beforeEach(() => {
  vi.stubEnv('RAIVSTREAM_5_ENABLED', 'true');
  findMany.mockResolvedValue([]);
  findFirst.mockResolvedValue(null);
  updateMany.mockResolvedValue({ count: 0 });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('the story guide switch', () => {
  it('covers every procedure, so a new one has to be added here', () => {
    expect(Object.keys(storyGuideRouter._def.procedures).sort()).toEqual([...Object.keys(CALLS), 'enabled'].sort());
  });

  it.each([undefined, '', 'false', '1', 'TRUE'])('refuses everything when the switch is %s', async (value) => {
    vi.stubEnv(SWITCH, value as string);
    for (const isR16 of [false, true]) {
      expect(await caller(isR16).enabled()).toBe(false);
      for (const [name, call] of Object.entries(CALLS)) expect([name, await codeOf(call(caller(isR16)))]).toEqual([name, 'FORBIDDEN']);
    }
    expect(await carriedCliffhanger(prisma as never, { chapterId: 'c' }, 'text')).toBeNull();
    for (const query of [findMany, findFirst, updateMany]) expect(query).not.toHaveBeenCalled();
  });

  it('stays off when the master switch is off', async () => {
    vi.stubEnv(SWITCH, 'true');
    vi.stubEnv('RAIVSTREAM_5_ENABLED', 'false');
    expect(await caller().enabled()).toBe(false);
    expect(await codeOf(caller().leaning())).toBe('FORBIDDEN');
  });

  it('lets every procedure through when it is on', async () => {
    vi.stubEnv(SWITCH, 'true');
    expect(await caller().enabled()).toBe(true);
    expect(await caller(true).enabled()).toBe(true);
    for (const [name, call] of Object.entries(CALLS)) expect([name, await codeOf(call(caller()))]).not.toEqual([name, 'FORBIDDEN']);
    expect(findMany).toHaveBeenCalled();
  });
});
