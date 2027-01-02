import { describe, expect, it } from 'vitest';
import { GUIDE_PARTS, guideLabel } from '@raivstream/api/src/lib/clipEdit/guide';
import { draftClip, emptyUgc, fromGuide, saveProblem, stillToDo, toGuide } from './ugc';

const limits = { maxClips: 20, maxTotalSeconds: 180, minClipSeconds: 0.5, maxCaptionLength: 120, maxTitleLength: 80 };
const film = (end = 5) => {
  const draft = emptyUgc();
  for (const { id } of GUIDE_PARTS) if (id !== 'cutaway') { draft.words[id] = 'Words'; draft.clips[id] = draftClip(id, `upload:${id}`, 0, end); }
  return { ...draft, title: 'Lunch boxes', paid: 'NO' as const, usedIt: true };
};
const isAi = (source: string) => source.startsWith('generated:');

describe('guided UGC page', () => {
  it('lists everything left to do, and nothing once it is complete', () => {
    expect(stillToDo(emptyUgc(), isAi)).toHaveLength(12);
    expect(stillToDo(film(), isAi)).toEqual([]);
  });

  it('refuses AI as proof but not elsewhere, and keeps the video under a minute', () => {
    const draft = film();
    draft.clips.cutaway = draftClip('cutaway', 'generated:a', 0, 4);
    expect(stillToDo(draft, isAi)).toEqual([]);
    draft.clips.proof = draftClip('proof', 'generated:a', 0, 4);
    expect(stillToDo(draft, isAi)[0]).toContain('not proof');
    expect(stillToDo(film(12), isAi)).toEqual([]);
    expect(stillToDo(film(12.1), isAi)[0]).toContain('under 60 seconds');
  });

  it('can be saved unfinished, but not without a subject or with a broken trim', () => {
    expect(saveProblem(emptyUgc(), {}, limits)).toContain('about');
    expect(saveProblem({ ...emptyUgc(), title: 'x' }, {}, limits)).toBeNull();
    const draft = film();
    draft.clips.proof!.end = '';
    expect(saveProblem(draft, {}, limits)).toBe('Check the trim on Proof.');
  });

  it('comes back the same after saving', () => {
    const draft = film();
    expect(fromGuide(draft.title, toGuide(draft))).toEqual(draft);
    expect(toGuide(draft)).not.toHaveProperty('title');
  });

  it('says what must be declared', () => {
    expect(guideLabel({ paid: 'NO', brand: 'Oriwa' }, false)).toBeNull();
    expect(guideLabel({ paid: 'PAID', brand: ' Oriwa ' }, true)).toBe('Ad for Oriwa. Includes clips made with AI');
  });
});
