import { describe, expect, it } from 'vitest';
import { clipProblem, draftProblem, draftSeconds, emptyDraft, errorText, formatSeconds, moveClip, toInput, type DraftClip } from './clipEditor';

const limits = { maxClips: 20, maxTotalSeconds: 180, minClipSeconds: 0.5, maxCaptionLength: 120, maxTitleLength: 80 };
const clip = (key: string, over: Partial<DraftClip> = {}): DraftClip => ({ key, source: `upload:${key}`, start: '0', end: '5', caption: '', ...over });

describe('clip editor', () => {
  it('moves a clip one place and stops at the ends', () => {
    const clips = [clip('a'), clip('b'), clip('c')];
    const keys = (list: DraftClip[]) => list.map(({ key }) => key).join('');
    expect(keys(moveClip(clips, 0, 1))).toBe('bac');
    expect(keys(moveClip(clips, 2, -1))).toBe('acb');
    expect(moveClip(clips, 0, -1)).toBe(clips);
    expect(moveClip(clips, 2, 1)).toBe(clips);
  });

  it('adds up lengths and ignores half-typed times', () => {
    expect(draftSeconds([clip('a'), clip('b', { start: '1.5', end: '2' }), clip('c', { end: '' }), clip('d', { start: '9' })])).toBe(5.5);
    expect([formatSeconds(4.04), formatSeconds(59.96), formatSeconds(65.25)]).toEqual(['4.0 s', '1 min 0.0 s', '1 min 5.3 s']);
  });

  it('explains a bad trim', () => {
    expect(clipProblem(clip('a'), 5, limits)).toBeNull();
    expect(clipProblem(clip('a', { start: '1.2', end: '1.7' }), 5, limits)).toBeNull();
    expect(clipProblem(clip('a', { end: '' }), 5, limits)).toContain('Enter a start');
    expect(clipProblem(clip('a', { end: '0.3' }), 5, limits)).toContain('half a second');
    expect(clipProblem(clip('a', { end: '6' }), 5, limits)).toContain('only 5.0 s');
    expect(clipProblem(clip('a', { end: '6' }), undefined, limits)).toBeNull();
  });

  it('says what stops the whole video', () => {
    const draft = emptyDraft();
    expect(draftProblem(draft, {}, limits)).toContain('at least one clip');
    expect(draftProblem({ ...draft, title: ' ', clips: [clip('a')] }, {}, limits)).toContain('name');
    expect(draftProblem({ ...draft, clips: [clip('a'), clip('b', { end: '0' })] }, {}, limits)).toContain('clip 2');
    expect(draftProblem({ ...draft, clips: [clip('a', { end: '181' })] }, {}, limits)).toContain('3 minutes');
    expect(draftProblem({ ...draft, clips: [clip('a')] }, {}, limits)).toBeNull();
  });

  it('sends numbers and leaves the page’s own keys behind', () => {
    expect(toInput({ ...emptyDraft(), clips: [clip('a', { start: '1.5' })] }).clips).toEqual([{ source: 'upload:a', start: 1.5, end: 5, caption: '' }]);
  });

  it('shows the rule that failed in place of the raw list', () => {
    expect(errorText({ message: '[{"code":"custom"}]', data: { zodError: { fieldErrors: { clips: ['Captions cannot show emoji.'] } } } })).toBe('Captions cannot show emoji.');
    expect(errorText({ message: 'Plain words.', data: { zodError: null } })).toBe('Plain words.');
  });
});
