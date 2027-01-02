import { describe, expect, it } from 'vitest';
import { CLIP_LIMITS, editFingerprint, editSchema, textToCheck, wrapCaption } from '../rules';
import { buildCutArgs } from '../render';

const clip = (over = {}) => ({ source: 'upload:a', start: 0, end: 5, caption: '', ...over });
const parse = (clips: unknown[], over = {}) => editSchema.safeParse({ title: 'My video', shape: 'PORTRAIT', clips, ...over });
const problem = (clips: unknown[], over = {}) => parse(clips, over).error?.issues[0]?.message;

describe('clip edit rules', () => {
  it('accepts a normal edit and tidies the words', () => {
    const result = parse([clip({ caption: '  Wait\nfor   it ', start: 1.2345 })]);
    expect(result.data?.clips[0]).toEqual({ source: 'upload:a', start: 1.23, end: 5, caption: 'Wait for it' });
  });

  it('explains what is wrong', () => {
    expect(problem([])).toBe('Add at least one clip.');
    expect(problem([clip({ end: 0.4 })])).toContain('half a second');
    expect(problem([clip({ start: 5, end: 1 })])).toContain('half a second');
    expect(problem(Array.from({ length: CLIP_LIMITS.maxClips + 1 }, () => clip({ end: 1 })))).toContain('20 clips');
    expect(problem([clip({ end: 100 }), clip({ end: 81 })])).toContain('3 minutes');
    expect(problem([clip({ caption: 'x'.repeat(121) })])).toContain('120 characters');
    expect(problem([clip()], { title: '  ' })).toContain('name');
    expect(parse([clip()], { shape: 'ROUND' }).success).toBe(false);
  });

  it('refuses emoji, which the caption font cannot draw, but keeps other marks and languages', () => {
    for (const caption of ['Wow 🔥', '🇳🇬', '👍🏽']) expect(problem([clip({ caption })])).toContain('emoji');
    for (const caption of ['Ẹ káàbọ̀ sí Èkó', '100% #1 * ₦500', 'Raiv™ ©2027']) expect(parse([clip({ caption })]).success).toBe(true);
  });

  it('checks the name and every caption, and nothing else', () => {
    expect(textToCheck({ title: 'T', clips: [clip({ caption: 'one' }), clip(), clip({ caption: 'two' })] })).toBe('T\none\ntwo');
  });

  it('gives a new fingerprint for a new order, trim, caption or shape, and not for the same edit', () => {
    const [a, b] = [clip(), clip({ source: 'film:b' })];
    const prints = [
      editFingerprint('PORTRAIT', [a, b]), editFingerprint('PORTRAIT', [b, a]), editFingerprint('SQUARE', [a, b]),
      editFingerprint('PORTRAIT', [clip({ end: 4 }), b]), editFingerprint('PORTRAIT', [clip({ caption: 'x' }), b]),
    ];
    expect(new Set(prints).size).toBe(5);
    expect(editFingerprint('PORTRAIT', [clip(), clip({ source: 'film:b' })])).toBe(prints[0]);
  });

  it('wraps captions without losing a word or a letter', () => {
    expect(wrapCaption('one two three', 5)).toEqual(['one two', 'three']);
    // The same number of letters needs more lines in capitals.
    expect(wrapCaption('market day is here today', 12)).toHaveLength(2);
    expect(wrapCaption('MARKET DAY IS HERE TODAY', 12).length).toBeGreaterThanOrEqual(2);
    expect(wrapCaption('W'.repeat(50), 17.6).every((line) => line.length <= 17)).toBe(true);
    for (const text of ['Ẹ káàbọ̀ sí Èkó '.repeat(6).trim(), `go ${'W'.repeat(60)} now`]) {
      expect(wrapCaption(text, 9).join('').replace(/ /g, '')).toBe(text.replace(/ /g, ''));
    }
    expect(wrapCaption('', 7)).toEqual([]);
  });

  it('never puts caption words in the FFmpeg command', () => {
    const args = buildCutArgs({ input: 'in', output: 'out', start: 1, frames: 30, hasAudio: false, width: 1080, height: 1920, captionFiles: ['C:/tmp/c.txt'] });
    expect(args.join(' ')).toContain("textfile='C\\:/tmp/c.txt':expansion=none");
    expect(args.join(' ')).toContain('anullsrc');
    const label = (labelFiles: string[]) => buildCutArgs({ input: 'in', output: 'out', start: 1, frames: 30, hasAudio: false, width: 1080, height: 1920, captionFiles: ['C:/tmp/c.txt'], labelFiles });
    expect(label([])).toEqual(args);
    expect(label(['C:/tmp/l.txt']).join(' ')).toMatch(/l\.txt':expansion=none.*:y=192,/);
  });
});
