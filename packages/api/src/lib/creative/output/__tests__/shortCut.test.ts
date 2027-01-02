import { describe, expect, it } from 'vitest';
import { END_CARD_SECONDS } from '../render';
import { CARD_SECONDS, maxScenesFor, planShortCut, SHORT_CUT_LENGTHS, shortCutProblem, type ShortCutScene } from '../shortCut';

const clips = (...seconds: Array<number | null>): ShortCutScene[] => seconds.map((clipSeconds) => ({ clipSeconds }));
const lengths = (scenes: ShortCutScene[], seconds: number) => planShortCut(scenes, seconds).map((moment) => moment.frames / 30);
const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

describe('short cut plan', () => {
  it('counts the same card the renderer adds', () => expect(CARD_SECONDS).toBe(END_CARD_SECONDS));

  it('keeps a moment from every scene and the whole closing scene', () => {
    const moments = planShortCut(clips(6, 6, 6, 5), 15);
    expect(moments).toHaveLength(4);
    expect(moments[3]).toEqual({ start: 0, frames: 150 });
    expect(moments[0]!.start).toBe(0); // the hook
    expect(moments[1]!.start).toBeCloseTo((6 - 8 / 3) / 2); // the middle
    expect(total(lengths(clips(6, 6, 6, 5), 15))).toBeCloseTo(13, 0);
  });

  it('keeps the end of a closing scene that is too long', () => {
    const [, , closing] = planShortCut(clips(10, 10, 20), 15);
    expect(closing!.frames / 30).toBe(10);
    expect(closing!.start).toBe(10);
  });

  it('plays a closing line in full, even when it is longer than its clip', () => {
    const scenes = clips(6, 6, 4);
    scenes[2]!.lineSeconds = 7;
    const moments = planShortCut(scenes, 15);
    expect(moments[2]!.start).toBe(0);
    expect(moments[2]!.frames / 30).toBeCloseTo(7.3, 1);
  });

  it('refuses to cut a closing line short', () => {
    const scenes = clips(6, 6, 4);
    scenes[2]!.lineSeconds = 11.5;
    expect(() => planShortCut(scenes, 15)).toThrow(/closing line takes 12 seconds/);
    expect(planShortCut(scenes, 30)).toHaveLength(3);
  });

  it('gives time a short clip cannot use to the others, and lets a still run', () => {
    expect(lengths(clips(1.2, 9, 9, 5), 15)).toEqual([1.2, 3.4, 3.4, 5].map((n) => expect.closeTo(n, 1)));
    expect(lengths(clips(1, null, 5), 15)).toEqual([1, 7, 5]);
  });

  it.each(SHORT_CUT_LENGTHS)('fits any film into %i seconds, with at least a second from each scene', (seconds) => {
    for (let count = 1; count <= maxScenesFor(seconds); count += 1) {
      for (const clip of [1.5, 5.184, 12, 90]) {
        const made = lengths(clips(...Array.from({ length: count }, () => clip)), seconds);
        expect(made).toHaveLength(count);
        expect(total(made)).toBeLessThanOrEqual(seconds - CARD_SECONDS + 1e-9);
        expect(Math.min(...made)).toBeGreaterThan(0.96);
      }
    }
    expect(shortCutProblem(maxScenesFor(seconds), seconds)).toBeNull();
    expect(shortCutProblem(maxScenesFor(seconds) + 1, seconds)).toMatch(/Choose a longer cut/);
  });
});
